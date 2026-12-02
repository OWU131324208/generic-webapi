(() => {
  'use strict';

  const MAX_ROUNDS = 5;

  const $ = (selector) => document.querySelector(selector);
  const els = {
    connection: $('.connection-indicator'),
    connectionLabel: $('#connectionLabel'),
    start: $('#startButton'),
    replyForm: $('#replyForm'),
    replyInput: $('#replyInput'),
    send: $('#sendButton'),
    characterCount: $('#characterCount'),
    log: $('#conversationLog'),
    welcome: $('#welcomeState'),
    round: $('#roundLabel'),
    caseLabel: $('#caseLabel'),
    meter: $('#satisfactionMeter'),
    fill: $('#satisfactionFill'),
    satisfaction: $('#satisfactionValue'),
    headerAvatar: $('#headerAvatar'),
    headerName: $('#headerName'),
    headerCaption: $('#headerCaption'),
    profileEmoji: $('#profileEmoji'),
    profilePortrait: $('#profilePortrait'),
    customerName: $('#customerName'),
    customerType: $('#customerType'),
    storeSituation: $('#storeSituation'),
    complaint: $('#complaintText'),
    profileStatus: $('#profileStatus'),
    profileBottom: $('.profile-bottom'),
    nextCustomer: $('#nextCustomerButton'),
    episode: $('#episodeNumber'),
    toast: $('#toast')
  };

  const state = {
    scenario: null,
    messages: [],
    recentCases: [],
    round: 0,
    satisfaction: 0,
    episode: 1,
    busy: false,
    ended: false,
    toastTimer: null
  };

  checkServerStatus();
  els.start.addEventListener('click', startCustomer);
  els.nextCustomer.addEventListener('click', startCustomer);
  els.replyInput.addEventListener('input', updateCharacterCount);
  els.replyInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      els.replyForm.requestSubmit();
    }
  });
  els.replyForm.addEventListener('submit', submitReply);

  async function checkServerStatus() {
    try {
      const response = await fetch('/api/customer-service/status');
      const status = await response.json();
      const ready = response.ok && status.ready === true;
      els.connection.classList.toggle('is-ready', ready);
      els.connectionLabel.textContent = ready ? 'AI接続可能' : 'サーバー設定を確認';
    } catch (_) {
      els.connection.classList.remove('is-ready');
      els.connectionLabel.textContent = 'サーバー未接続';
    }
  }

  async function startCustomer() {
    if (state.busy) return;

    clearCurrentSession();
    state.busy = true;
    setStartLoading(true);
    setProfileStatus('お客様をお呼びしています', false);
    try {
      const scenario = await requestScenario();
      state.scenario = normalizeScenario(scenario);
      state.satisfaction = state.scenario.starting_satisfaction;
      state.messages = [{ role: 'assistant', content: state.scenario.opening_line }];
      state.recentCases.push({ store: state.scenario.store_name, complaint: state.scenario.complaint });
      state.recentCases = state.recentCases.slice(-5);
      renderScenario();
      appendMessage('customer', state.scenario.opening_line);
      updateRoundAndSatisfaction();
      setProfileStatus('受付中', true);
      showReplyComposer();
    } catch (error) {
      showToast(error.message || 'お客様を呼び出せませんでした。サーバーの設定をご確認ください。', true);
      setProfileStatus('受付開始前', false);
    } finally {
      state.busy = false;
      setStartLoading(false);
    }
  }

  async function requestScenario() {
    const recentCases = state.recentCases.length
      ? JSON.stringify(state.recentCases, null, 2)
      : 'まだありません。';
    const messages = [{
      role: 'user',
      content: `これまでのお客様のクレーム（似た題材を避けるために参照）:\n${recentCases}\n\n過去と異なる、新しいお客様のシナリオを作成してください。`
    }];
    return requestJson(messages, 'scenario');
  }

  async function submitReply(event) {
    event.preventDefault();
    const text = els.replyInput.value.trim();
    if (!text || state.busy || state.ended || !state.scenario) return;

    state.busy = true;
    els.replyInput.value = '';
    updateCharacterCount();
    const playerRow = appendMessage('player', text);
    const typing = appendTypingIndicator();
    setComposerEnabled(false);
    setProfileStatus('返事を考えています', true);

    try {
      const messages = [
        { role: 'system', content: makeRoleplayPrompt() },
        ...state.messages,
        { role: 'user', content: text }
      ];
      const result = normalizeReaction(await requestJson(messages, 'reply'));
      state.messages.push({ role: 'user', content: text });
      state.messages.push({ role: 'assistant', content: result.customer_reply });
      state.round += 1;
      state.satisfaction = result.satisfaction;
      typing.remove();
      appendMessage('customer', result.customer_reply);
      updateRoundAndSatisfaction();

      if (result.resolved) {
        finishSession(true, result.feedback, result.ending);
      } else if (state.round >= MAX_ROUNDS) {
        finishSession(false, result.feedback, result.ending);
      } else {
        setProfileStatus('受付中', true);
        setComposerEnabled(true);
        els.replyInput.focus();
      }
    } catch (error) {
      typing.remove();
      playerRow.remove();
      els.replyInput.value = text;
      updateCharacterCount();
      setComposerEnabled(true);
      setProfileStatus('受付中', true);
      showToast(error.message || '返事を送れませんでした。もう一度お試しください。', true);
    } finally {
      state.busy = false;
    }
  }

  function makeRoleplayPrompt() {
    return [
      `お客様のシナリオ: ${JSON.stringify(state.scenario)}`,
      `現在は${state.round + 1}回目の接客ラリーです。最大${MAX_ROUNDS}回で終了します。`
    ].join('\n');
  }

  async function requestJson(messages, promptType) {
    let response;
    try {
      response = await fetch('/api/customer-service', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages, promptType })
      });
    } catch (_) {
      throw new Error('サーバーに接続できませんでした。時間をおいてもう一度お試しください。');
    }

    let payload;
    try { payload = await response.json(); } catch (_) { payload = null; }
    if (!response.ok) {
      const message = payload?.error?.message || payload?.message || `APIエラー (${response.status})`;
      throw new Error(message);
    }
    const text = payload?.content;
    if (typeof text !== 'string') throw new Error('サーバーから予期しない形式の応答がありました。');
    try {
      return parseJsonObject(text);
    } catch (_) {
      throw new Error('AIの応答を読み取れませんでした。もう一度お試しください。');
    }
  }

  function parseJsonObject(text) {
    const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    try { return JSON.parse(cleaned); } catch (_) {
      const start = cleaned.indexOf('{');
      const end = cleaned.lastIndexOf('}');
      if (start < 0 || end <= start) throw new Error('JSON object not found');
      return JSON.parse(cleaned.slice(start, end + 1));
    }
  }

  function normalizeScenario(value) {
    if (!value || typeof value !== 'object') throw new Error('お客様の設定を作成できませんでした。もう一度お試しください。');
    const scenario = {
      customer_name: cleanString(value.customer_name, '本日のお客様'),
      personality: cleanString(value.personality, '少しご立腹'),
      store_name: cleanString(value.store_name, '街のお店'),
      situation: cleanString(value.situation, '店内でお客様からお申し出がありました。'),
      complaint: cleanString(value.complaint, ''),
      opening_line: cleanString(value.opening_line, ''),
      avatar: cleanString(value.avatar, '🙂').slice(0, 4),
      starting_satisfaction: clampNumber(value.starting_satisfaction, 0, 25, 12)
    };
    if (!scenario.complaint || !scenario.opening_line) {
      throw new Error('お客様の設定が不完全でした。もう一度お客を呼んでください。');
    }
    return scenario;
  }

  function normalizeReaction(value) {
    if (!value || typeof value !== 'object' || !cleanString(value.customer_reply, '')) {
      throw new Error('お客様の返事を読み取れませんでした。もう一度お試しください。');
    }
    return {
      customer_reply: cleanString(value.customer_reply, ''),
      satisfaction: clampNumber(value.satisfaction, 0, 100, state.satisfaction),
      resolved: value.resolved === true,
      feedback: cleanString(value.feedback, '丁寧に対応できました。'),
      ending: cleanString(value.ending, '')
    };
  }

  function renderScenario() {
    els.welcome.classList.add('is-hidden');
    els.headerAvatar.textContent = state.scenario.avatar;
    els.headerName.textContent = state.scenario.customer_name;
    els.headerCaption.textContent = state.scenario.personality;
    els.profileEmoji.textContent = state.scenario.avatar;
    els.customerName.textContent = state.scenario.customer_name;
    els.customerType.textContent = state.scenario.personality;
    els.storeSituation.textContent = `${state.scenario.store_name} — ${state.scenario.situation}`;
    els.complaint.textContent = state.scenario.complaint;
    els.caseLabel.textContent = state.scenario.store_name;
    els.episode.textContent = String(state.episode).padStart(2, '0');
  }

  function appendMessage(kind, message) {
    const row = document.createElement('div');
    row.className = `chat-row ${kind}`;
    const avatar = document.createElement('span');
    avatar.className = 'chat-avatar';
    avatar.textContent = kind === 'player' ? '店' : (state.scenario?.avatar || '🙂');
    avatar.setAttribute('aria-hidden', 'true');
    const wrap = document.createElement('div');
    wrap.className = 'bubble-wrap';
    const meta = document.createElement('span');
    meta.className = 'bubble-meta';
    meta.textContent = kind === 'player' ? 'あなた · 店員' : `${state.scenario?.customer_name || 'お客様'}`;
    const bubble = document.createElement('div');
    bubble.className = 'chat-bubble';
    bubble.textContent = message;
    wrap.append(meta, bubble);
    row.append(avatar, wrap);
    els.log.append(row);
    scrollConversation();
    return row;
  }

  function appendTypingIndicator() {
    const row = document.createElement('div');
    row.className = 'chat-row typing-row';
    const avatar = document.createElement('span');
    avatar.className = 'chat-avatar';
    avatar.textContent = state.scenario.avatar;
    avatar.setAttribute('aria-hidden', 'true');
    const typing = document.createElement('span');
    typing.className = 'typing-indicator';
    typing.setAttribute('aria-label', 'お客様が返事を考えています');
    typing.innerHTML = '<i></i><i></i><i></i>';
    row.append(avatar, typing);
    els.log.append(row);
    scrollConversation();
    return row;
  }

  function updateRoundAndSatisfaction() {
    els.round.textContent = state.round === 0 ? '受付中' : `ラリー ${state.round} / ${MAX_ROUNDS}`;
    els.satisfaction.textContent = `${state.satisfaction}%`;
    els.fill.style.width = `${state.satisfaction}%`;
    els.meter.setAttribute('aria-valuenow', String(state.satisfaction));
  }

  function showReplyComposer() {
    els.replyForm.classList.remove('is-hidden');
    els.start.classList.add('is-hidden');
    setComposerEnabled(true);
    els.replyInput.focus();
  }

  function setComposerEnabled(enabled) {
    els.replyInput.disabled = !enabled;
    els.send.disabled = !enabled;
  }

  function updateCharacterCount() {
    els.characterCount.textContent = `${els.replyInput.value.length} / 1200`;
  }

  function setStartLoading(loading) {
    els.start.disabled = loading;
    els.start.querySelector('span').textContent = loading ? 'お客様をお呼びしています…' : 'お客を呼ぶ';
    els.nextCustomer.disabled = loading;
  }

  function setProfileStatus(text, active) {
    els.profileStatus.textContent = text;
    els.profileBottom.classList.toggle('is-active', active);
    els.headerCaption.textContent = state.scenario ? state.scenario.personality : 'あなたの対応を待っています';
  }

  function finishSession(resolved, feedback, ending) {
    state.ended = true;
    els.replyForm.classList.add('is-hidden');
    setProfileStatus(resolved ? '対応完了' : '対応終了', false);
    els.round.textContent = resolved ? '納得いただけました' : 'ラリー上限に到達';
    const card = document.createElement('section');
    card.className = `result-card ${resolved ? 'is-success' : 'is-unresolved'}`;
    const resultLabel = document.createElement('span');
    resultLabel.className = 'result-label';
    resultLabel.textContent = resolved ? '対応完了 · CASE CLOSED' : '今回の対応 · SESSION ENDED';
    const title = document.createElement('h3');
    title.textContent = resolved ? 'お客様に納得いただけました。' : '今回は納得に届きませんでした。';
    const endingText = document.createElement('p');
    endingText.textContent = ending || (resolved ? 'ご対応ありがとうございました。' : 'またの機会に、別の伝え方を試してみましょう。');
    const feedbackLabel = document.createElement('strong');
    feedbackLabel.textContent = '対応のふりかえり';
    const feedbackText = document.createElement('p');
    feedbackText.textContent = feedback;
    card.append(resultLabel, title, endingText, feedbackLabel, feedbackText);
    els.log.append(card);
    els.nextCustomer.classList.remove('is-hidden');
    els.nextCustomer.focus({ preventScroll: true });
    scrollConversation();
  }

  function clearCurrentSession() {
    if (state.scenario) state.episode += 1;
    els.episode.textContent = String(state.episode).padStart(2, '0');
    state.scenario = null;
    state.messages = [];
    state.round = 0;
    state.satisfaction = 0;
    state.ended = false;
    els.log.replaceChildren(els.welcome);
    els.welcome.classList.remove('is-hidden');
    els.replyForm.classList.add('is-hidden');
    els.nextCustomer.classList.add('is-hidden');
    els.start.classList.remove('is-hidden');
    els.start.disabled = true;
    els.start.querySelector('span').textContent = 'お客様をお呼びしています…';
    els.caseLabel.textContent = '本日の対応記録';
    els.round.textContent = '呼び出し中';
    els.satisfaction.textContent = '—';
    els.fill.style.width = '0%';
    els.meter.setAttribute('aria-valuenow', '0');
    els.headerAvatar.textContent = '?';
    els.headerName.textContent = 'お客様';
    els.profileEmoji.textContent = '☕';
    els.customerName.textContent = 'まだいません';
    els.customerType.textContent = 'お客を呼んでください';
    els.storeSituation.textContent = 'カウンターは静かです。次のお客様をお待ちしています。';
    els.complaint.textContent = 'どんなクレームが届くでしょう？';
  }

  function cleanString(value, fallback) {
    return typeof value === 'string' && value.trim() ? value.trim() : fallback;
  }

  function clampNumber(value, min, max, fallback) {
    const number = Number(value);
    return Number.isFinite(number) ? Math.max(min, Math.min(max, Math.round(number))) : fallback;
  }

  function scrollConversation() {
    requestAnimationFrame(() => { els.log.scrollTop = els.log.scrollHeight; });
  }

  function showToast(message, isError = false) {
    window.clearTimeout(state.toastTimer);
    els.toast.textContent = message;
    els.toast.classList.toggle('is-error', isError);
    els.toast.classList.add('is-visible');
    state.toastTimer = window.setTimeout(() => els.toast.classList.remove('is-visible'), 4300);
  }
})();
