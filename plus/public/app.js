(() => {
  'use strict';

  const MAX_ROUNDS = 5;
  const SHIFT_SIZE = 3;
  const VIP_CHANCE = 0.1;
  const $ = (selector) => document.querySelector(selector);
  const els = {
    connection: $('#connection'), connectionText: $('#connectionText'), episode: $('#episode'),
    start: $('#startButton'), next: $('#nextButton'), replyForm: $('#replyForm'), input: $('#replyInput'),
    send: $('#sendButton'), manager: $('#managerButton'), close: $('#closeButton'), charCount: $('#charCount'),
    log: $('#chatLog'), welcome: $('#welcome'), round: $('#roundLabel'), caseLabel: $('#caseLabel'),
    meter: $('#meter'), meterFill: $('#meterFill'), satisfaction: $('#satisfaction'), avatarMini: $('#avatarMini'),
    customerMini: $('#customerMini'), personalityMini: $('#personalityMini'), avatarLarge: $('#avatarLarge'),
    customerName: $('#customerName'), personality: $('#personality'), faceMood: $('#faceMood'), situation: $('#situation'),
    vipBadge: $('#vipBadge'), visitorTitle: $('#visitorTitle'),
    complaint: $('#complaint'), profileStatus: $('#profileStatus'), toast: $('#toast'),
    shiftCounter: $('#shiftCounter'), shiftHint: $('#shiftHint'), endShift: $('#endShiftButton')
  };
  const state = {
    scenario: null, messages: [], recentCases: [], round: 0, satisfaction: 0,
    episode: 1, busy: false, ended: false, exitReason: 'round_limit', toastTimer: null,
    shiftCases: [], shiftReported: false, rankSubmitted: false
  };

  CustomerPortrait.render(els.avatarMini, 'お客様', 50, true);
  CustomerPortrait.render(els.avatarLarge, 'お客様', 50);
  checkServerStatus();
  els.start.addEventListener('click', startCustomer);
  els.next.addEventListener('click', continueAfterCase);
  els.endShift.addEventListener('click', () => showShiftReport(false));
  els.replyForm.addEventListener('submit', (event) => {
    event.preventDefault();
    sendReply(els.input.value.trim(), null);
  });
  els.input.addEventListener('input', updateCharacterCount);
  els.input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      els.replyForm.requestSubmit();
    }
  });
  els.manager.addEventListener('click', () => sendReply(
    'この件は私だけでは判断できないため、責任者に引き継ぎます。少々お待ちください。',
    'escalation'
  ));
  els.close.addEventListener('click', () => sendReply(
    'ご案内できる内容は以上です。これ以上の対応は責任者に引き継ぎ、本日の窓口対応を終了します。',
    'closed'
  ));

  async function checkServerStatus() {
    try {
      const response = await fetch('/api/status');
      const status = await response.json();
      const ready = response.ok && status.ready === true;
      els.connection.classList.toggle('ready', ready);
      els.connectionText.textContent = ready ? 'AI接続可能' : 'APIキーを確認';
    } catch (_) {
      els.connection.classList.remove('ready');
      els.connectionText.textContent = 'サーバー未接続';
    }
  }

  async function startCustomer() {
    if (state.busy) return;
    clearSession();
    state.busy = true;
    els.start.disabled = true;
    els.start.textContent = 'お客様をお呼びしています…';
    setProfileStatus('お客様をお呼びしています', false);
    try {
      const recent = state.recentCases.length ? JSON.stringify(state.recentCases) : 'まだありません';
      const isVip = Math.random() < VIP_CHANCE;
      const rawScenario = await requestJson('scenario', [{
        role: 'user', content: `過去のケース（重複回避用）: ${recent}\n今回の重要なお客様フラグ: ${isVip ? 'あり' : 'なし'}\n新しいお客様のシナリオを作成してください。`
      }]);
      const scenario = normalizeScenario(rawScenario, isVip);
      state.scenario = scenario;
      state.satisfaction = scenario.starting_satisfaction;
      state.messages = [{ role: 'assistant', content: scenario.opening_line }];
      state.recentCases.push({ store: scenario.store_name, complaint: scenario.complaint });
      state.recentCases = state.recentCases.slice(-5);
      renderScenario();
      appendMessage('customer', scenario.opening_line);
      updateMeter();
      setProfileStatus('受付中', true);
      els.shiftHint.textContent = `本日のシフト · ${state.shiftCases.length} / ${SHIFT_SIZE} 件対応済み`;
      showComposer(true);
    } catch (error) {
      showToast(error.message || 'お客様を呼び出せませんでした。', true);
      setProfileStatus('受付開始前', false);
      els.start.disabled = false;
      els.start.innerHTML = 'お客を呼ぶ <span aria-hidden="true">→</span>';
    } finally {
      state.busy = false;
    }
  }

  async function sendReply(text, action) {
    if (!text || state.busy || state.ended || !state.scenario) return;
    state.busy = true;
    els.input.value = '';
    updateCharacterCount();
    const playerRow = appendMessage('player', text);
    const typing = appendTypingIndicator();
    setComposerEnabled(false);
    setProfileStatus(action === 'escalation' ? '責任者へ引き継ぎ中' : '返事を考えています', true);

    try {
      const rolePrompt = [
        `お客様のシナリオ: ${JSON.stringify(state.scenario)}`,
        `現在は${state.round + 1}回目の接客ラリーです。最大${MAX_ROUNDS}回です。`,
        action === 'escalation' ? '店員が責任者への引き継ぎを選びました。お客様として短く反応してください。' : '',
        action === 'closed' ? '店員が窓口対応の終了を宣言しました。お客様として短く反応してください。' : ''
      ].filter(Boolean).join('\n');
      const result = normalizeReaction(await requestJson('reply', [
        { role: 'system', content: rolePrompt },
        ...state.messages,
        { role: 'user', content: text }
      ]));
      state.messages.push({ role: 'user', content: text });
      state.messages.push({ role: 'assistant', content: result.customer_reply });
      state.round += 1;
      state.satisfaction = result.satisfaction;
      typing.remove();
      appendMessage('customer', result.customer_reply);
      updateRoundAndMeter();

      if (result.resolved) {
        await finishSession('resolved');
      } else if (action) {
        await finishSession(action);
      } else if (state.round >= MAX_ROUNDS) {
        await finishSession('round_limit');
      } else {
        setProfileStatus('受付中', true);
        setComposerEnabled(true);
        els.input.focus();
      }
    } catch (error) {
      typing.remove();
      playerRow.remove();
      els.input.value = action ? '' : text;
      updateCharacterCount();
      setComposerEnabled(true);
      setProfileStatus('受付中', true);
      showToast(error.message || '返事を送れませんでした。もう一度お試しください。', true);
    } finally {
      state.busy = false;
    }
  }

  async function finishSession(exitReason) {
    if (state.ended) return;
    state.ended = true;
    state.exitReason = exitReason;
    showComposer(false);
    els.manager.disabled = true;
    els.close.disabled = true;
    setProfileStatus(exitReason === 'resolved' ? '対応完了' : '今回の対応終了', false);
    els.round.textContent = exitReason === 'resolved' ? 'お客様が納得' : `ラリー ${state.round} / ${MAX_ROUNDS} · 評価中`;

    const card = document.createElement('section');
    card.className = 'result-card';
    card.setAttribute('aria-live', 'polite');
    card.innerHTML = '<div class="review-loading">会話全体を振り返っています…</div>';
    els.log.append(card);
    scrollConversation();

    try {
      const transcript = state.messages.map((message) => ({
        speaker: message.role === 'user' ? '店員' : 'お客様',
        text: message.content
      }));
      const evaluation = normalizeReview(await requestJson('review', [{
        role: 'user',
        content: JSON.stringify({
          scenario: state.scenario,
          transcript,
          final_satisfaction: state.satisfaction,
          customer_resolved: exitReason === 'resolved',
          exit_reason: exitReason
        })
      }]));
      const caseRecord = renderReview(card, evaluation);
      state.shiftCases.push(caseRecord);
      els.round.textContent = exitReason === 'resolved' ? '対応完了' : '対応終了';
    } catch (error) {
      card.replaceChildren();
      const heading = document.createElement('h3');
      heading.className = 'result-title';
      heading.textContent = 'ふりかえりを取得できませんでした';
      const message = document.createElement('p');
      message.className = 'ending-line';
      message.textContent = error.message || 'サーバーの設定を確認してください。';
      card.append(heading, message);
      showToast('会話は終了しましたが、評価AIに接続できませんでした。', true);
    }
    updateShiftProgress();
    if (state.shiftCases.length >= SHIFT_SIZE) {
      await showShiftReport(true);
    } else {
      els.next.textContent = '次のお客様へ →';
      els.next.classList.remove('hidden');
      els.endShift.classList.toggle('hidden', state.shiftCases.length === 0);
      els.endShift.disabled = false;
      if (state.shiftCases.length > 0) {
        els.shiftHint.textContent = `シフト成績を確認できます · ${state.shiftCases.length} / ${SHIFT_SIZE} 件対応済み`;
      }
      els.next.focus({ preventScroll: true });
    }
    scrollConversation();
  }

  async function requestJson(promptType, messages) {
    let response;
    try {
      response = await fetch('/api/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ promptType, messages })
      });
    } catch (_) {
      throw new Error('サーバーに接続できませんでした。起動状態をご確認ください。');
    }
    let payload;
    try { payload = await response.json(); } catch (_) { payload = null; }
    if (!response.ok) {
      throw new Error(payload?.error?.message || `APIエラー (${response.status})`);
    }
    if (typeof payload?.content !== 'string') throw new Error('AIから予期しない形式の返答がありました。');
    const cleaned = payload.content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    try { return JSON.parse(cleaned); } catch (_) {
      const start = cleaned.indexOf('{');
      const end = cleaned.lastIndexOf('}');
      if (start < 0 || end <= start) throw new Error('AIの返答をJSONとして読み取れませんでした。');
      return JSON.parse(cleaned.slice(start, end + 1));
    }
  }

  function normalizeScenario(value, isVip) {
    if (!value || typeof value !== 'object') throw new Error('お客様の設定を作成できませんでした。');
    const scenario = {
      customer_name: cleanString(value.customer_name, '本日のお客様'),
      personality: cleanString(value.personality, '少しご立腹'),
      store_name: cleanString(value.store_name, '街のお店'),
      situation: cleanString(value.situation, '店内でお客様からお申し出がありました。'),
      complaint: cleanString(value.complaint, ''),
      opening_line: cleanString(value.opening_line, ''),
      starting_satisfaction: clampNumber(value.starting_satisfaction, 0, 25, 12),
      is_vip: isVip,
      visitor_title: isVip ? cleanString(value.visitor_title, '会社役員') : ''
    };
    if (!scenario.complaint || !scenario.opening_line) throw new Error('お客様の設定が不完全でした。');
    return scenario;
  }

  function normalizeReaction(value) {
    if (!value || typeof value !== 'object' || !cleanString(value.customer_reply, '')) {
      throw new Error('お客様の返事を読み取れませんでした。');
    }
    return {
      customer_reply: cleanString(value.customer_reply, ''),
      satisfaction: clampNumber(value.satisfaction, 0, 100, state.satisfaction),
      resolved: value.resolved === true
    };
  }

  function normalizeReview(value) {
    if (!value || typeof value !== 'object') throw new Error('評価データを読み取れませんでした。');
    const validEndings = ['service_success', 'firm_boundary', 'good_escalation', 'verbal_victory', 'unresolved'];
    const sourceScores = value.skill_scores && typeof value.skill_scores === 'object' ? value.skill_scores : {};
    return {
      ending_type: validEndings.includes(value.ending_type) ? value.ending_type : 'unresolved',
      customer_comment: cleanString(value.customer_comment, 'ご利用ありがとうございました。'),
      skill_scores: {
        empathy: clampNumber(sourceScores.empathy, 0, 2, 1),
        explanation: clampNumber(sourceScores.explanation, 0, 2, 1),
        alternatives: clampNumber(sourceScores.alternatives, 0, 2, 1),
        boundaries: clampNumber(sourceScores.boundaries, 0, 2, 1),
        judgment: clampNumber(sourceScores.judgment, 0, 2, 1),
        verbal_comeback: clampNumber(sourceScores.verbal_comeback, 0, 2, 0)
      },
      good_point: cleanString(value.good_point, '最後まで落ち着いて対応しました。'),
      next_tip: cleanString(value.next_tip, '相手の要望を確認してから、できることを伝えてみましょう。'),
      ending_line: cleanString(value.ending_line, '今回の対応が終了しました。')
    };
  }

  function renderScenario() {
    const item = state.scenario;
    els.welcome.classList.add('hidden');
    CustomerPortrait.render(els.avatarMini, item.customer_name, state.satisfaction, true, item.is_vip);
    CustomerPortrait.render(els.avatarLarge, item.customer_name, state.satisfaction, false, item.is_vip);
    els.customerMini.textContent = item.customer_name;
    els.personalityMini.textContent = item.personality;
    els.customerName.textContent = item.customer_name;
    els.vipBadge.classList.toggle('hidden', !item.is_vip);
    els.visitorTitle.classList.toggle('hidden', !item.is_vip);
    els.visitorTitle.textContent = item.is_vip ? `肩書き：${item.visitor_title}` : '';
    els.personality.textContent = item.personality;
    els.situation.textContent = `${item.store_name} — ${item.situation}`;
    els.complaint.textContent = item.complaint;
    els.caseLabel.textContent = item.store_name;
    els.episode.textContent = String(state.episode).padStart(2, '0');
  }

  function appendMessage(kind, message) {
    const row = document.createElement('div');
    row.className = `chat-row ${kind}`;
    const avatar = document.createElement('span');
    avatar.className = 'chat-avatar';
    if (kind === 'player') {
      avatar.textContent = '店';
      avatar.setAttribute('aria-hidden', 'true');
    } else {
      avatar.setAttribute('role', 'img');
      CustomerPortrait.render(avatar, state.scenario?.customer_name || 'お客様', state.satisfaction, true, state.scenario?.is_vip);
    }
    const wrap = document.createElement('div');
    wrap.className = 'bubble-wrap';
    const meta = document.createElement('span');
    meta.className = 'bubble-meta';
    meta.textContent = kind === 'player'
      ? 'あなた · 店員'
      : `${state.scenario?.customer_name || 'お客様'}${state.scenario?.is_vip ? ` · ${state.scenario.visitor_title}` : ''}`;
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
    avatar.setAttribute('role', 'img');
    CustomerPortrait.render(avatar, state.scenario.customer_name, state.satisfaction, true, state.scenario.is_vip);
    const typing = document.createElement('span');
    typing.className = 'typing-indicator';
    typing.setAttribute('aria-label', 'お客様が返事を考えています');
    typing.innerHTML = '<i></i><i></i><i></i>';
    row.append(avatar, typing);
    els.log.append(row);
    scrollConversation();
    return row;
  }

  function renderReview(card, review) {
    const endings = {
      service_success: ['神対応', 'END · SERVICE SUCCESS'],
      firm_boundary: ['毅然対応', 'END · FIRM BOUNDARY'],
      good_escalation: ['見事な引き継ぎ', 'END · GOOD ESCALATION'],
      verbal_victory: ['口げんか勝利', 'END · VERBAL VICTORY'],
      unresolved: ['今回は未解決', 'END · UNRESOLVED']
    };
    const [titleText, kickerText] = endings[review.ending_type];
    card.dataset.ending = review.ending_type;
    const customerStars = Math.min(5, Math.floor(state.satisfaction / 20) + 1);
    const serviceKeys = ['empathy', 'explanation', 'alternatives', 'boundaries', 'judgment'];
    const total = serviceKeys.reduce((sum, key) => sum + review.skill_scores[key], 0);
    const serviceStars = Math.max(1, Math.min(5, Math.ceil(total / 2)));
    const skills = [
      ['共感・傾聴', 'empathy'], ['説明', 'explanation'], ['代案', 'alternatives'],
      ['線引き', 'boundaries'], ['状況判断', 'judgment']
    ];
    const stars = (score) => `${'★'.repeat(score)}${'☆'.repeat(5 - score)}`;

    const kicker = makeElement('div', 'result-kicker', kickerText);
    const title = makeElement('h3', 'result-title', titleText);
    const ending = makeElement('p', 'ending-line', review.ending_line);
    const ratings = document.createElement('div');
    ratings.className = 'ratings';
    const customerRating = document.createElement('div');
    customerRating.className = 'rating';
    customerRating.append(makeElement('small', '', 'お客様の評価'), makeElement('strong', '', stars(customerStars)), makeElement('em', '', `納得度 ${state.satisfaction}%`));
    const serviceRating = document.createElement('div');
    serviceRating.className = 'rating';
    serviceRating.append(makeElement('small', '', '店員としての対応'), makeElement('strong', 'green-stars', stars(serviceStars)), makeElement('em', '', `対応力 ${total} / 10`));
    ratings.append(customerRating, serviceRating);

    const skillTitle = makeElement('p', 'skill-title', '対応スキル');
    const skillsWrap = document.createElement('div');
    skillsWrap.className = 'skills';
    for (const [label, key] of skills) {
      const item = document.createElement('div');
      item.className = 'skill';
      const name = makeElement('span', '', label);
      const track = document.createElement('span');
      track.className = 'skill-track';
      const fill = document.createElement('i');
      fill.style.width = `${review.skill_scores[key] * 50}%`;
      track.append(fill);
      item.append(name, track, makeElement('b', '', `${review.skill_scores[key]}/2`));
      skillsWrap.append(item);
    }

    const verbalSkill = document.createElement('div');
    verbalSkill.className = 'verbal-skill';
    const verbalHeading = document.createElement('div');
    verbalHeading.className = 'verbal-skill-heading';
    verbalHeading.append(
      makeElement('strong', '', '口げんか・切り返し力'),
      makeElement('b', '', `${review.skill_scores.verbal_comeback}/2`)
    );
    const verbalTrack = document.createElement('span');
    verbalTrack.className = 'skill-track';
    const verbalFill = document.createElement('i');
    verbalFill.style.width = `${review.skill_scores.verbal_comeback * 50}%`;
    verbalTrack.append(verbalFill);
    verbalSkill.append(verbalHeading, verbalTrack, makeElement('small', '', '論点を押さえた返しを評価。暴言だけでは加点されません。'));

    const quote = makeElement('p', 'review-line', `お客様のひとこと：「${review.customer_comment}」`);
    const coach = document.createElement('div');
    coach.className = 'coach';
    const good = document.createElement('div');
    good.append(makeElement('b', '', 'よかった点'), makeElement('p', '', review.good_point));
    const tip = document.createElement('div');
    tip.append(makeElement('b', '', '次に試すなら'), makeElement('p', '', review.next_tip));
    coach.append(good, tip);
    card.replaceChildren(kicker, title, ending, ratings, skillTitle, skillsWrap, verbalSkill, quote, coach);
    return {
      customer_name: state.scenario.customer_name,
      store_name: state.scenario.store_name,
      ending_type: review.ending_type,
      title: titleText,
      customer_stars: customerStars,
      service_stars: serviceStars,
      service_score: total * 10,
      verbal_score: review.skill_scores.verbal_comeback,
      is_vip: state.scenario.is_vip,
      visitor_title: state.scenario.visitor_title
    };
  }

  function updateShiftProgress() {
    els.shiftCounter.textContent = `シフト ${state.shiftCases.length} / ${SHIFT_SIZE}件`;
    els.shiftHint.textContent = `本日のシフト · ${state.shiftCases.length} / ${SHIFT_SIZE} 件対応済み`;
  }

  function continueAfterCase() {
    if (state.shiftReported) {
      state.shiftCases = [];
      state.shiftReported = false;
      state.rankSubmitted = false;
      updateShiftProgress();
      els.endShift.classList.add('hidden');
      els.shiftHint.textContent = '新しいシフトを始めましょう。';
    }
    startCustomer();
  }

  function getShiftSummary() {
    const count = state.shiftCases.length;
    const averageCustomerStars = count
      ? state.shiftCases.reduce((sum, item) => sum + item.customer_stars, 0) / count
      : 0;
    const averageServiceStars = count
      ? state.shiftCases.reduce((sum, item) => sum + item.service_stars, 0) / count
      : 0;
    const averageServiceScore = count
      ? state.shiftCases.reduce((sum, item) => sum + item.service_score, 0) / count
      : 0;
    const averageVerbalScore = count
      ? state.shiftCases.reduce((sum, item) => sum + item.verbal_score, 0) / count
      : 0;
    const vipCount = state.shiftCases.filter((item) => item.is_vip).length;
    const leaderboardScore = Math.round(averageServiceScore * count / SHIFT_SIZE);
    return { count, averageCustomerStars, averageServiceStars, averageServiceScore, averageVerbalScore, vipCount, leaderboardScore };
  }

  async function showShiftReport() {
    if (state.shiftReported || state.shiftCases.length === 0) return;
    state.shiftReported = true;
    showComposer(false);
    els.endShift.classList.add('hidden');
    els.next.classList.add('hidden');
    setProfileStatus('シフト終了', false);

    const summary = getShiftSummary();
    const card = document.createElement('section');
    card.className = 'result-card shift-report';
    const kicker = makeElement('div', 'result-kicker', 'SHIFT REPORT · 本日の勤務記録');
    const title = makeElement('h3', 'result-title', 'おつかれさまでした！');
    const subtitle = makeElement('p', 'ending-line', `${summary.count}人のお客様を対応しました（重要なお客様 ${summary.vipCount}人）。`);
    const totals = document.createElement('div');
    totals.className = 'shift-total';
    totals.append(
      makeShiftTotal('お客様の平均評価', `${summary.averageCustomerStars.toFixed(1)} ★`),
      makeShiftTotal('店員対応の平均', `${summary.averageServiceStars.toFixed(1)} ★`),
      makeShiftTotal('切り返し力の平均', `${summary.averageVerbalScore.toFixed(1)} / 2`),
      makeShiftTotal('ランキングスコア', `${summary.leaderboardScore} 点`)
    );
    const list = document.createElement('div');
    list.className = 'shift-entries';
    state.shiftCases.forEach((item, index) => {
      const row = document.createElement('div');
      row.className = 'shift-entry';
      const label = document.createElement('span');
      const customer = item.is_vip ? `${item.customer_name} · VIP ${item.visitor_title}` : item.customer_name;
      label.append(
        makeElement('strong', '', `${customer} · ${item.title}`),
        makeElement('small', '', `接客★${item.service_stars} · 切り返し ${item.verbal_score}/2`)
      );
      row.append(
        makeElement('span', 'shift-entry-rank', `0${index + 1}`),
        label,
        makeElement('b', 'shift-entry-score', `${item.service_score}点`)
      );
      list.append(row);
    });

    const note = makeElement('p', 'leader-note', `ランキングは接客対応力で計算します。口げんかスキルは別記録です。同じサーバーで遊ぶ人に共有されます。登録は任意です。`);
    const form = document.createElement('form');
    form.className = 'nickname-form';
    const label = document.createElement('label');
    label.textContent = 'ランキング用ニックネーム';
    const input = document.createElement('input');
    input.type = 'text';
    input.name = 'nickname';
    input.maxLength = 18;
    input.autocomplete = 'nickname';
    input.placeholder = 'ニックネーム';
    input.required = true;
    try { input.value = localStorage.getItem('desk-plus-nickname') || ''; } catch (_) { /* Local storage is optional. */ }
    label.append(input);
    const submit = document.createElement('button');
    submit.type = 'submit';
    submit.textContent = 'ランキングに登録';
    form.append(label, submit);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      submitShiftScore(input.value, submit);
    });

    const board = document.createElement('div');
    board.className = 'leaderboard';
    board.id = 'shiftLeaderboard';
    renderLeaderboard(board, [], null, 'ランキングを読み込んでいます…');
    card.append(kicker, title, subtitle, totals, list, note, form, board);
    els.log.append(card);
    els.round.textContent = 'シフト終了';
    els.shiftHint.textContent = '本日のシフトを締めました。';
    els.next.textContent = '次のシフトへ →';
    els.next.classList.remove('hidden');
    els.next.focus({ preventScroll: true });
    scrollConversation();
    loadLeaderboard(board);
  }

  function makeShiftTotal(label, value) {
    const box = document.createElement('div');
    box.append(makeElement('small', '', label), makeElement('strong', '', value));
    return box;
  }

  async function submitShiftScore(rawNickname, button) {
    if (state.rankSubmitted) return;
    const nickname = rawNickname.trim().slice(0, 18);
    if (!nickname) return;
    const summary = getShiftSummary();
    button.disabled = true;
    button.textContent = '登録中…';
    try {
      const response = await fetch('/api/leaderboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nickname, score: summary.leaderboardScore, cases: summary.count })
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error?.message || 'ランキングに登録できませんでした。');
      state.rankSubmitted = true;
      try { localStorage.setItem('desk-plus-nickname', nickname); } catch (_) { /* Local storage is optional. */ }
      button.textContent = `第${payload.rank}位に登録しました`;
      const board = $('#shiftLeaderboard');
      if (board) renderLeaderboard(board, payload.entries || [], payload.entry?.id, 'まだランキング記録がありません。');
    } catch (error) {
      button.disabled = false;
      button.textContent = 'もう一度登録';
      showToast(error.message || 'ランキングに接続できませんでした。', true);
    }
  }

  async function loadLeaderboard(board) {
    try {
      const response = await fetch('/api/leaderboard');
      const payload = await response.json();
      if (!response.ok) throw new Error('ランキングを取得できませんでした。');
      renderLeaderboard(board, payload.entries || [], null, 'まだランキング記録がありません。');
    } catch (_) {
      renderLeaderboard(board, [], null, 'ランキングサーバーに接続できませんでした。');
    }
  }

  function renderLeaderboard(container, entries, highlightedId, emptyMessage) {
    const heading = makeElement('h4', '', 'みんなのランキング · TOP 10');
    const list = document.createElement('ol');
    if (entries.length === 0) {
      container.replaceChildren(heading, makeElement('p', 'leader-empty', emptyMessage));
      return;
    }
    entries.forEach((entry, index) => {
      const row = document.createElement('li');
      if (entry.id === highlightedId) row.classList.add('is-you');
      row.append(
        makeElement('span', 'leader-rank', `${index + 1}.`),
        makeElement('span', 'leader-name', entry.nickname),
        makeElement('b', 'leader-score', `${entry.score}点`)
      );
      list.append(row);
    });
    const note = makeElement('p', 'leader-note', 'ニックネームとシフトスコアを表示しています。');
    container.replaceChildren(heading, list, note);
  }

  async function continueAfterCase() {
    if (state.shiftReported) {
      state.shiftCases = [];
      state.shiftReported = false;
      state.rankSubmitted = false;
      updateShiftProgress();
      els.endShift.classList.add('hidden');
      els.shiftHint.textContent = '新しいシフトを始めましょう。';
    }
    await startCustomer();
  }

  function makeElement(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    element.textContent = text;
    return element;
  }

  function updateRoundAndMeter() {
    els.round.textContent = `ラリー ${state.round} / ${MAX_ROUNDS}`;
    updateMeter();
  }

  function updateMeter() {
    els.satisfaction.textContent = `${state.satisfaction}%`;
    els.meterFill.style.width = `${state.satisfaction}%`;
    els.meter.setAttribute('aria-valuenow', String(state.satisfaction));
    const mood = getCustomerMood(state.satisfaction);
    els.faceMood.textContent = state.scenario ? mood.label : '受付前';
    if (state.scenario) {
      CustomerPortrait.render(els.avatarMini, state.scenario.customer_name, state.satisfaction, true, state.scenario.is_vip);
      CustomerPortrait.render(els.avatarLarge, state.scenario.customer_name, state.satisfaction, false, state.scenario.is_vip);
      els.avatarLarge.setAttribute('aria-label', `${state.scenario.is_vip ? '重要なお客様、' : ''}${mood.label}の表情のお客様`);
      for (const face of els.log.querySelectorAll('.chat-row.customer .chat-avatar, .typing-row .chat-avatar')) {
        CustomerPortrait.render(face, state.scenario.customer_name, state.satisfaction, true, state.scenario.is_vip);
      }
    }
  }

  function getCustomerMood(satisfaction) {
    if (satisfaction >= 80) return { label: 'ほっとした' };
    if (satisfaction >= 60) return { label: '少し落ち着いた' };
    if (satisfaction >= 40) return { label: '様子見' };
    if (satisfaction >= 20) return { label: '不満' };
    return { label: 'ご立腹' };
  }

  function showComposer(show) {
    els.replyForm.classList.toggle('hidden', !show);
    if (show) {
      setComposerEnabled(true);
      els.input.focus();
    }
  }

  function setComposerEnabled(enabled) {
    els.input.disabled = !enabled;
    els.send.disabled = !enabled;
    els.manager.disabled = !enabled;
    els.close.disabled = !enabled;
  }

  function updateCharacterCount() {
    els.charCount.textContent = `${els.input.value.length} / 1200`;
  }

  function setProfileStatus(text, active) {
    els.profileStatus.textContent = text;
    els.profileStatus.classList.toggle('active', active);
  }

  function clearSession() {
    if (state.scenario) state.episode += 1;
    state.scenario = null;
    state.messages = [];
    state.round = 0;
    state.satisfaction = 0;
    state.ended = false;
    state.exitReason = 'round_limit';
    els.episode.textContent = String(state.episode).padStart(2, '0');
    els.log.replaceChildren(els.welcome);
    els.welcome.classList.remove('hidden');
    els.replyForm.classList.add('hidden');
    els.next.classList.add('hidden');
    els.manager.disabled = false;
    els.close.disabled = false;
    els.start.disabled = false;
    els.start.innerHTML = 'お客を呼ぶ <span aria-hidden="true">→</span>';
    els.caseLabel.textContent = '本日の対応記録';
    els.round.textContent = '呼び出し中';
    els.satisfaction.textContent = '—';
    els.meterFill.style.width = '0%';
    els.meter.setAttribute('aria-valuenow', '0');
    CustomerPortrait.render(els.avatarMini, 'お客様', 50, true);
    els.customerMini.textContent = 'お客様';
    els.personalityMini.textContent = 'あなたの対応を待っています';
    CustomerPortrait.render(els.avatarLarge, 'お客様', 50);
    els.faceMood.textContent = '受付前';
    els.customerName.textContent = 'まだいません';
    els.personality.textContent = 'お客を呼んでください';
    els.vipBadge.classList.add('hidden');
    els.visitorTitle.classList.add('hidden');
    els.visitorTitle.textContent = '';
    els.situation.textContent = 'カウンターは静かです。次のお客様をお待ちしています。';
    els.complaint.textContent = 'どんなクレームが届くでしょう？';
    setProfileStatus('受付開始前', false);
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
    els.toast.classList.toggle('error', isError);
    els.toast.classList.add('visible');
    state.toastTimer = window.setTimeout(() => els.toast.classList.remove('visible'), 4300);
  }
})();
