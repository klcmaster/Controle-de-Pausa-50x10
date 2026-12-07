(() => {
  /*/ Constantes de regra de negócio (em segundos)
  const WORK_MIN_SECONDS = 50 * 60;  // 50 minutos
  const BREAK_MIN_SECONDS = 10 * 60; // 10 minutos
  const PRE_ALERT_OFFSET = 60;       // 1 minuto antes

  // Estado persistente
  const STORAGE_KEY_RECORDS = "pausa5010_records_v1";
  const STORAGE_KEY_PROFILE = "pausa5010_profile_v1";
  const STORAGE_KEY_ACTIVE  = "pausa5010_active_v1";

  let records = JSON.parse(localStorage.getItem(STORAGE_KEY_RECORDS) || "{}");
  let profile = JSON.parse(localStorage.getItem(STORAGE_KEY_PROFILE) || '{"name":"","id":"","unit":""}');
  let activeSession = JSON.parse(localStorage.getItem(STORAGE_KEY_ACTIVE) || "null");
  // activeSession = { status: 'working'|'break', startTime: ms, targetSeconds: number, preAlertFired: bool, mainAlertFired: bool }*/

  // Valores padrão (em minutos inteiros)
  const DEFAULT_RULES = {
    workMin: 50,
    breakMin: 10,
    preAlertMin: 1
  };

  // Estado persistente
  const STORAGE_KEY_RECORDS = "pausa5010_records_v1";
  const STORAGE_KEY_PROFILE = "pausa5010_profile_v1";
  const STORAGE_KEY_ACTIVE  = "pausa5010_active_v1";
  const STORAGE_KEY_RULES   = "pausa5010_rules_v1";
  const STORAGE_KEY_DIAG    = "pausa5010_diag_v1";
  const MAX_DIAG_ENTRIES    = 120;

  let records = JSON.parse(localStorage.getItem(STORAGE_KEY_RECORDS) || "{}");
  let profile = JSON.parse(localStorage.getItem(STORAGE_KEY_PROFILE) || '{"name":"","id":"","unit":""}');
  let activeSession = JSON.parse(localStorage.getItem(STORAGE_KEY_ACTIVE) || "null");
  let rules = {
    ...DEFAULT_RULES,
    ...JSON.parse(localStorage.getItem(STORAGE_KEY_RULES) || "{}")
  };

  function getWorkMinSeconds() {
    return Math.max(1, parseInt(rules.workMin, 10) || DEFAULT_RULES.workMin) * 60;
  }

  function getBreakMinSeconds() {
    return Math.max(1, parseInt(rules.breakMin, 10) || DEFAULT_RULES.breakMin) * 60;
  }

  function getPreAlertOffsetSeconds(targetSeconds) {
    const configured = Math.max(0, parseInt(rules.preAlertMin, 10) || 0) * 60;
    if (configured === 0) return 0;
    if (targetSeconds <= configured) {
      return Math.max(5, Math.floor(targetSeconds * 0.25));
    }
    return configured;
  }

  let soundEnabled = true;
  let alarmInterval = null;
  let audioCtx = null;

  // Referências DOM
  const elTimerCard = document.getElementById("timer-card");
  const elStatusLabel = document.getElementById("status-label");
  const elTargetInfo = document.getElementById("target-info");
  const elTimerDisplay = document.getElementById("timer-display");
  const elProgressBar = document.getElementById("progress-bar");
  const elComplianceHint = document.getElementById("compliance-hint");
  const elAlertBox = document.getElementById("alert-box");
  const elAlertTitle = document.getElementById("alert-title");
  const elAlertDesc = document.getElementById("alert-desc");

  const btnStartWork = document.getElementById("btn-start-work");
  const btnStartBreak = document.getElementById("btn-start-break");
  const btnEndBreak = document.getElementById("btn-end-break");
  const btnExitWork = document.getElementById("btn-exit-work");
  const btnSilence = document.getElementById("btn-silence");
  const btnSoundToggle = document.getElementById("btn-sound-toggle");

  const elDateSelector = document.getElementById("date-selector");
  const elCurrentDateBadge = document.getElementById("current-date-badge");
  const elEventsList = document.getElementById("events-list");
  const elPlainReport = document.getElementById("plain-report");
  const elPdfBreaksPreview = document.getElementById("pdf-breaks-preview");

  // Utilitários de Data/Hora
  function getTodayISO() {
    const now = new Date();
    const offset = now.getTimezoneOffset() * 60000;
    return new Date(now - offset).toISOString().split("T")[0];
  }

  function formatTimeHHMM(dateObj) {
    const h = String(dateObj.getHours()).padStart(2, "0");
    const m = String(dateObj.getMinutes()).padStart(2, "0");
    return `${h}:${m}`;
  }

  function formatDurationMMSS(totalSec) {
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }

  function formatDateBR(isoDate) {
    const [y, m, d] = isoDate.split("-");
    return `${d}/${m}/${y}`;
  }

  function ensureDayData(dateISO) {
    if (!records[dateISO]) {
      records[dateISO] = { events: [], breakNotes: {} };
    }
    return records[dateISO];
  }

  function saveAll() {
    localStorage.setItem(STORAGE_KEY_RECORDS, JSON.stringify(records));
    localStorage.setItem(STORAGE_KEY_PROFILE, JSON.stringify(profile));
    localStorage.setItem(STORAGE_KEY_ACTIVE, JSON.stringify(activeSession));
    localStorage.setItem(STORAGE_KEY_RULES, JSON.stringify(rules));
  }

  let diagEntries = JSON.parse(localStorage.getItem(STORAGE_KEY_DIAG) || "[]");
  let lastTickPerf = performance.now();
  let hiddenAtMs = null;

  function formatDiagTime(dateObj = new Date()) {
    const h = String(dateObj.getHours()).padStart(2, "0");
    const m = String(dateObj.getMinutes()).padStart(2, "0");
    const s = String(dateObj.getSeconds()).padStart(2, "0");
    const ms = String(dateObj.getMilliseconds()).padStart(3, "0");
    return `${h}:${m}:${s}.${ms}`;
  }

  function addDiagLog(msg) {
    const line = `[${formatDiagTime()}] ${msg}`;
    diagEntries.push(line);
    if (diagEntries.length > MAX_DIAG_ENTRIES) {
      diagEntries = diagEntries.slice(-MAX_DIAG_ENTRIES);
    }
    try {
      localStorage.setItem(STORAGE_KEY_DIAG, JSON.stringify(diagEntries));
    } catch {
      // ignora erro de quota
    }
    const diagOutput = document.getElementById("diag-log-output");
    if (diagOutput && !document.getElementById("modal-diag").classList.contains("hidden")) {
      renderDiagLog();
    }
  }

  function renderDiagLog() {
    const elDiagOutput = document.getElementById("diag-log-output");
    if (!elDiagOutput) return;
    elDiagOutput.textContent = diagEntries.length
      ? diagEntries.join("\n")
      : "Nenhum evento de diagnóstico registrado ainda.";
    elDiagOutput.scrollTop = elDiagOutput.scrollHeight;
  }

  // =========================================================
  // SINTETIZADOR DE ÁUDIO (WEB AUDIO API)
  // =========================================================
  function initAudio() {
    if (!audioCtx) {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (AudioContext) audioCtx = new AudioContext();
    }
    if (audioCtx && audioCtx.state === "suspended") {
      audioCtx.resume();
    }
  }

  function playBeep(freq = 660, duration = 0.25, volume = 0.15) {
    if (!soundEnabled) return;
    initAudio();
    if (!audioCtx) return;

    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(freq, audioCtx.currentTime);

    gain.gain.setValueAtTime(volume, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + duration);

    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + duration);
  }

  function playPreAlert() {
    // Alerta curto e baixo (1 minuto antes)
    playBeep(520, 0.22, 0.12);
    if ("vibrate" in navigator) navigator.vibrate(150);
  }

  function startContinuousAlert() {
    stopContinuousAlert();
    const triggerPulse = () => {
      playBeep(880, 0.25, 0.35);
      setTimeout(() => playBeep(1046, 0.3, 0.35), 300);
      if ("vibrate" in navigator) navigator.vibrate([250, 150, 250]);
    };
    triggerPulse();
    alarmInterval = setInterval(triggerPulse, 3000);
  }

  function stopContinuousAlert() {
    if (alarmInterval) {
      clearInterval(alarmInterval);
      alarmInterval = null;
    }
  }

  // =========================================================
  // NOTIFICAÇÕES VIA SERVICE WORKER
  // =========================================================
  let swRegistration = null;

  async function registerServiceWorkerAndAskPermission() {
    if (!("serviceWorker" in navigator)) return;

    try {
      swRegistration = await navigator.serviceWorker.register("./sw.js");
      if ("Notification" in window && Notification.permission === "default") {
        await Notification.requestPermission();
      }
    } catch (err) {
      console.warn("Falha ao registrar Service Worker:", err);
    }
  }

  async function sendSystemNotification({ title, body, tag, renotify = false, requireInteraction = false, vibrate = [150] }) {
    const perm = "Notification" in window ? Notification.permission : "unsupported";
    if (perm !== "granted") {
      addDiagLog(`Notif ignorada [${tag}]: permissão=${perm}`);
      return;
    }

    const payload = {
      type: "SHOW_NOTIFICATION",
      title,
      body,
      tag,
      renotify,
      requireInteraction,
      vibrate,
      url: "./index.html"
    };

    try {
      const reg = swRegistration || (await navigator.serviceWorker.ready);
      if (reg && reg.active) {
        addDiagLog(`Enviando p/ SW active [${tag}] (vis=${document.visibilityState})`);
        reg.active.postMessage(payload);
      } else if (reg && reg.showNotification) {
        addDiagLog(`Enviando p/ reg.showNotification [${tag}] (vis=${document.visibilityState})`);
        await reg.showNotification(title, {
          body,
          tag,
          renotify,
          requireInteraction,
          vibrate
        });
        addDiagLog(`reg.showNotification OK [${tag}]`);
      } else {
        addDiagLog(`Sem SW ativo para [${tag}]`);
      }
    } catch (err) {
      addDiagLog(`Erro em sendSystemNotification [${tag}]: ${err && err.message ? err.message : err}`);
    }
  }

  async function clearSystemNotifications(reason = "ação no app") {
    if (!("serviceWorker" in navigator)) return;
    try {
      const reg = swRegistration || (await navigator.serviceWorker.ready);
      if (reg && reg.active) {
        reg.active.postMessage({
          type: "CLOSE_NOTIFICATIONS",
          prefix: "pausa5010-",
          reason
        });
      } else if (reg && reg.getNotifications) {
        const list = await reg.getNotifications();
        list.forEach((n) => {
          if (n.tag && n.tag.startsWith("pausa5010-")) n.close();
        });
      }
    } catch (err) {
      addDiagLog(`Erro ao limpar notificações (${reason}): ${err && err.message ? err.message : err}`);
    }
  }

  // =========================================================
  // CONTROLE DE EVENTOS E TRANSIÇÕES DE ESTADO
  // =========================================================
  function addEvent(type, customTime = null, dateISO = getTodayISO()) {
    const dayData = ensureDayData(dateISO);
    const timeStr = customTime || formatTimeHHMM(new Date());
    dayData.events.push({
      id: Date.now() + Math.random().toString(16).slice(2, 6),
      type,
      time: timeStr
    });
    // Ordena cronologicamente pelo horário HH:MM
    dayData.events.sort((a, b) => a.time.localeCompare(b.time));
    saveAll();
    renderAll();
  }

function startWork() {
    initAudio();
    registerServiceWorkerAndAskPermission();
    stopContinuousAlert();
    clearSystemNotifications("início de atividade");
    addEvent("Entrada");
    activeSession = {
      status: "working",
      startTime: Date.now(),
      targetSeconds: getWorkMinSeconds(),
      preAlertFired: false,
      mainAlertFired: false
    };
    addDiagLog(`Sessão iniciada: status=${activeSession.status}, target=${activeSession.targetSeconds}s, vis=${document.visibilityState}`);
    saveAll();
    updateTimerUI();
  }

  function startBreak() {
    initAudio();
    registerServiceWorkerAndAskPermission();
    const minWorkSec = getWorkMinSeconds();
    const elapsed = getElapsedSeconds();
    if (elapsed < minWorkSec) {
      const minsWorked = Math.floor(elapsed / 60);
      const minWorkConfigured = Math.round(minWorkSec / 60);
      const ok = confirm(
        `Atenção: você trabalhou ${minsWorked} min (o mínimo configurado é ${minWorkConfigured} min antes da pausa).\n\nDeseja iniciar a pausa mesmo assim?`
      );
      if (!ok) return;
    }
    stopContinuousAlert();
    clearSystemNotifications("início de pausa");
    elAlertBox.classList.add("hidden");
    elTimerCard.classList.remove("status-alert");
    addEvent("Inicio Pausa");
    activeSession = {
      status: "break",
      startTime: Date.now(),
      targetSeconds: getBreakMinSeconds(),
      preAlertFired: false,
      mainAlertFired: false
    };
    addDiagLog(`Sessão iniciada: status=${activeSession.status}, target=${activeSession.targetSeconds}s, vis=${document.visibilityState}`);
    saveAll();
    updateTimerUI();
  }

  function endBreak() {
    initAudio();
    registerServiceWorkerAndAskPermission();
    const minBreakSec = getBreakMinSeconds();
    const elapsed = getElapsedSeconds();
    if (elapsed < minBreakSec) {
      const minsBreak = Math.floor(elapsed / 60);
      const minBreakConfigured = Math.round(minBreakSec / 60);
      const ok = confirm(
        `Atenção: o descanso atual tem ${minsBreak} min (a regra configurada exige pausa igual ou superior a ${minBreakConfigured} min).\n\nDeseja encerrar a pausa agora?`
      );
      if (!ok) return;
    }
    stopContinuousAlert();
    clearSystemNotifications("fim de pausa");
    elAlertBox.classList.add("hidden");
    elTimerCard.classList.remove("status-alert");
    addEvent("Fim Pausa");
    activeSession = {
      status: "working",
      startTime: Date.now(),
      targetSeconds: getWorkMinSeconds(),
      preAlertFired: false,
      mainAlertFired: false
    };
    addDiagLog(`Sessão iniciada: status=${activeSession.status}, target=${activeSession.targetSeconds}s, vis=${document.visibilityState}`);
    saveAll();
    updateTimerUI();
  }

  function exitWork() {
    stopContinuousAlert();
    clearSystemNotifications("registro de saída");
    addEvent("Saída");
    activeSession = null;
    saveAll();
    updateTimerUI();
  }

  function snoozeAlert(extraMinutes) {
    if (!activeSession || isNaN(extraMinutes) || extraMinutes <= 0) return;
    stopContinuousAlert();
    clearSystemNotifications(`soneca +${extraMinutes}min`);
    const elapsed = getElapsedSeconds();
    activeSession.targetSeconds = elapsed + extraMinutes * 60;
    activeSession.preAlertFired = false;
    activeSession.mainAlertFired = false;
    elAlertBox.classList.add("hidden");
    elTimerCard.classList.remove("status-alert");
    saveAll();
    updateTimerUI();
  }

  function getElapsedSeconds() {
    if (!activeSession) return 0;
    return Math.max(0, Math.floor((Date.now() - activeSession.startTime) / 1000));
  }

  // =========================================================
  // LOOP DO CRONÔMETRO E ATUALIZAÇÃO DE INTERFACE
  // =========================================================
  function updateTimerUI() {
    const nowPerf = performance.now();
    const tickGapMs = Math.round(nowPerf - lastTickPerf);
    lastTickPerf = nowPerf;

    if (activeSession && tickGapMs > 2500) {
      addDiagLog(
        `Tick atrasado: gap=${tickGapMs}ms, elapsed=${getElapsedSeconds()}s, target=${activeSession.targetSeconds}s, vis=${document.visibilityState}`
      );
    }

    if (!activeSession) {
      elTimerCard.className = "card status-idle";
      elStatusLabel.textContent = "FORA DE ATIVIDADE";
      elTargetInfo.textContent = "Meta: 50 min";
      elTimerDisplay.textContent = "00:00";
      elProgressBar.style.width = "0%";
      elProgressBar.classList.remove("goal-reached");
      elComplianceHint.textContent = 'Pressione "Iniciar Atividade" ao registrar sua entrada.';
      elComplianceHint.classList.remove("ready");
      elAlertBox.classList.add("hidden");

      btnStartWork.classList.remove("hidden");
      btnStartBreak.classList.add("hidden");
      btnEndBreak.classList.add("hidden");
      btnExitWork.classList.add("hidden");
      return;
    }

    const elapsed = getElapsedSeconds();
    const isWorking = activeSession.status === "working";
    const ruleMin = isWorking ? getWorkMinSeconds() : getBreakMinSeconds();
    const ruleMinMinutes = Math.round(ruleMin / 60);
    const target = activeSession.targetSeconds;
    const preAlertOffset = getPreAlertOffsetSeconds(target);
    elTimerDisplay.textContent = formatDurationMMSS(elapsed);
    const pct = Math.min(100, (elapsed / target) * 100);
    elProgressBar.style.width = `${pct}%`;

    const targetMins = Math.round(target / 60);
    elTargetInfo.textContent = `Alerta: ${targetMins} min`;

    if (isWorking) {
      elTimerCard.classList.remove("status-idle", "status-break");
      elTimerCard.classList.add("status-working");
      elStatusLabel.textContent = "EM ATIVIDADE";

      btnStartWork.classList.add("hidden");
      btnStartBreak.classList.remove("hidden");
      btnEndBreak.classList.add("hidden");
      btnExitWork.classList.remove("hidden");

      if (elapsed >= ruleMin) {
        elProgressBar.classList.add("goal-reached");
        elComplianceHint.textContent = `✓ Mínimo de ${ruleMinMinutes} min atingido. Pausa liberada!`;
        elComplianceHint.classList.add("ready");
      } else {
        const rem = Math.ceil((ruleMin - elapsed) / 60);
        elProgressBar.classList.remove("goal-reached");
        elComplianceHint.textContent = `Faltam ${rem} min para completar ${ruleMinMinutes} min de atividade.`;
        elComplianceHint.classList.remove("ready");
      }
    } else {
      elTimerCard.classList.remove("status-idle", "status-working");
      elTimerCard.classList.add("status-break");
      elStatusLabel.textContent = "EM PAUSA DE DESCANSO";

      btnStartWork.classList.add("hidden");
      btnStartBreak.classList.add("hidden");
      btnEndBreak.classList.remove("hidden");
      btnExitWork.classList.add("hidden");

      if (elapsed >= ruleMin) {
        elProgressBar.classList.add("goal-reached");
        elComplianceHint.textContent = `✓ Pausa mínima de ${ruleMinMinutes} min concluída.`;
        elComplianceHint.classList.add("ready");
      } else {
        const rem = Math.ceil((ruleMin - elapsed) / 60);
        elProgressBar.classList.remove("goal-reached");
        elComplianceHint.textContent = `Descanso mínimo obrigatório: faltam ${rem} min.`;
        elComplianceHint.classList.remove("ready");
      }
    }

    // Disparo do pré-alerta (1 min antes)
    if (preAlertOffset > 0 && !activeSession.preAlertFired && elapsed >= target - preAlertOffset && elapsed < target) {
      activeSession.preAlertFired = true;
      saveAll();
      playPreAlert();
      sendSystemNotification({
        title: isWorking ? "⏳ Pausa chegando em 1 min" : "⏳ Retorno em 1 min",
        body: isWorking
          ? "Prepare-se para iniciar sua pausa de 10 minutos."
          : "Seu descanso de 10 minutos está terminando.",
        tag: `pausa5010-${activeSession.status}-${activeSession.startTime}-pre`,
        renotify: false,
        requireInteraction: false,
        vibrate: [150]
      });
    }

    // Disparo do alerta principal (tempo atingido)
    if (elapsed >= target) {
      elTimerCard.classList.add("status-alert");
      elAlertBox.classList.remove("hidden");
      elAlertTitle.textContent = isWorking
        ? "⏰ Hora da Pausa de Descanso!"
        : "⏰ Fim da Pausa de Descanso!";
      elAlertDesc.textContent = isWorking
        ? "Você atingiu o tempo programado de atividade. Inicie a pausa ou adie:"
        : "O tempo de descanso terminou. Retorne à atividade ou adie:";

      if (!activeSession.mainAlertFired) {
        activeSession.mainAlertFired = true;
        saveAll();
        startContinuousAlert();
        sendSystemNotification({
          title: isWorking ? "⏰ Hora da Pausa de Descanso!" : "⏰ Fim da Pausa de Descanso!",
          body: isWorking
            ? "Tempo de atividade atingido. Abra o app para iniciar a pausa ou adiar."
            : "Tempo de descanso concluído. Abra o app para voltar à atividade ou adiar.",
          tag: `pausa5010-${activeSession.status}-${activeSession.startTime}-main`,
          renotify: true,
          requireInteraction: true,
          vibrate: [300, 150, 300, 150, 300]
        });
      }
    }
  }

  // =========================================================
  // RENDERIZAÇÃO DE LISTAS, RELATÓRIO E FORMULÁRIO PDF
  // =========================================================
  function extractBreakPairs(events) {
    const pairs = [];
    let currentStart = null;

    events.forEach((ev) => {
      if (ev.type === "Inicio Pausa") {
        currentStart = ev.time;
      } else if (ev.type === "Fim Pausa") {
        pairs.push({
          start: currentStart || "--:--",
          end: ev.time
        });
        currentStart = null;
      }
    });

    if (currentStart) {
      pairs.push({ start: currentStart, end: "" });
    }
    return pairs;
  }

  function renderAll() {
    const selectedDate = elDateSelector.value || getTodayISO();
    const dayData = ensureDayData(selectedDate);
    const events = dayData.events;

    // 1. Lista de eventos editáveis
    if (events.length === 0) {
      elEventsList.innerHTML = `<div class="card" style="text-align:center;color:var(--text-muted)">Nenhum registro nesta data.</div>`;
    } else {
      elEventsList.innerHTML = events
        .map(
          (ev) => `
          <div class="event-item">
            <div class="event-info">
              <strong>${ev.type}</strong>
              <span>Toque no horário para ajustar</span>
            </div>
            <button class="event-time-badge" onclick="openEditModal('${ev.id}')">${ev.time}</button>
          </div>
        `
        )
        .join("");
    }

    // 2. Relatório em texto simples (Espelho completo do ponto)
    if (events.length === 0) {
      elPlainReport.textContent = "Sem registros para gerar o espelho.";
    } else {
      elPlainReport.textContent = events
        .map((ev) => {
          const label = `${ev.type}:`.padEnd(15, " ");
          return `${label}${ev.time}`;
        })
        .join("\n");
    }

    // 3. Preview das pausas para o formulário PDF + campos de observação
    const breakPairs = extractBreakPairs(events);
    if (breakPairs.length === 0) {
      elPdfBreaksPreview.innerHTML = `<div style="font-size:0.85rem;color:var(--text-muted)">Nenhuma pausa registrada nesta data.</div>`;
    } else {
      elPdfBreaksPreview.innerHTML = breakPairs
        .slice(0, 8)
        .map((pair, idx) => {
          const noteVal = dayData.breakNotes[idx] || "";
          return `
            <div class="break-obs-row">
              <span>Pausa ${idx + 1}: ${pair.start} às ${pair.end || "em andamento"}</span>
              <input
                type="text"
                placeholder="Observação para a linha ${idx + 1} (opcional)"
                value="${noteVal.replace(/"/g, "&quot;")}"
                oninput="updateBreakNote(${idx}, this.value)"
              />
            </div>
          `;
        })
        .join("");
    }
  }

  function clearSelectedDayRecords() {
    const selectedDate = elDateSelector.value || getTodayISO();
    const dayData = ensureDayData(selectedDate);

    if (dayData.events.length === 0 && Object.keys(dayData.breakNotes || {}).length === 0) {
      return alert(`Não há registros para limpar em ${formatDateBR(selectedDate)}.`);
    }

    const ok = confirm(
      `Deseja realmente apagar todos os registros e observações do dia ${formatDateBR(selectedDate)}? Essa ação não pode ser desfeita.`
    );
    if (!ok) return;

    delete records[selectedDate];

    if (selectedDate === getTodayISO() && activeSession) {
      stopContinuousAlert();
      activeSession = null;
      elAlertBox.classList.add("hidden");
      elTimerCard.classList.remove("status-alert");
    }

    saveAll();
    updateTimerUI();
    renderAll();
  }

  window.updateBreakNote = (index, value) => {
    const selectedDate = elDateSelector.value || getTodayISO();
    const dayData = ensureDayData(selectedDate);
    dayData.breakNotes[index] = value;
    saveAll();
  };

  function prepareAndPrintPDF() {
    const selectedDate = elDateSelector.value || getTodayISO();
    const dayData = ensureDayData(selectedDate);
    const breakPairs = extractBreakPairs(dayData.events);

    // Preenche cabeçalho do formulário
    document.getElementById("pdf-emp-name").textContent = profile.name || "";
    document.getElementById("pdf-emp-id").textContent = profile.id || "";
    document.getElementById("pdf-emp-unit").textContent = profile.unit || "";
    document.getElementById("pdf-date").textContent = formatDateBR(selectedDate);

    // Preenche as 8 linhas fixas do formulário CAIXA
    const tbody = document.getElementById("pdf-table-body");
    let rowsHtml = "";

    for (let i = 0; i < 8; i++) {
      const pair = breakPairs[i];
      const obs = dayData.breakNotes[i] || "";

      const formatSlot = (hhmm) => {
        if (!hhmm || !hhmm.includes(":")) return "____ : ____";
        const [hh, mm] = hhmm.split(":");
        return `${hh} : ${mm}`;
      };

      rowsHtml += `
        <tr>
          <td><strong>${i + 1}</strong></td>
          <td>${pair ? formatSlot(pair.start) : "____ : ____"}</td>
          <td>${pair && pair.end ? formatSlot(pair.end) : "____ : ____"}</td>
          <td class="pdf-obs-col">${obs}</td>
        </tr>
      `;
    }

    tbody.innerHTML = rowsHtml;

    // Aciona impressão nativa (Salvar como PDF)
    window.print();
  }

  // =========================================================
  // MODAIS DE EDIÇÃO E PERFIL
  // =========================================================
  window.openEditModal = (eventId) => {
    const selectedDate = elDateSelector.value || getTodayISO();
    const dayData = ensureDayData(selectedDate);
    const ev = dayData.events.find((item) => item.id === eventId);
    if (!ev) return;

    document.getElementById("modal-event-title").textContent = "Editar Registro";
    document.getElementById("edit-event-id").value = ev.id;
    document.getElementById("edit-event-type").value = ev.type;
    document.getElementById("edit-event-time").value = ev.time;
    document.getElementById("btn-delete-event").classList.remove("hidden");
    document.getElementById("modal-event").classList.remove("hidden");
  };

  document.getElementById("btn-add-manual").addEventListener("click", () => {
    document.getElementById("modal-event-title").textContent = "Adicionar Registro Manual";
    document.getElementById("edit-event-id").value = "";
    document.getElementById("edit-event-type").value = "Entrada";
    document.getElementById("edit-event-time").value = formatTimeHHMM(new Date());
    document.getElementById("btn-delete-event").classList.add("hidden");
    document.getElementById("modal-event").classList.remove("hidden");
  });

  document.getElementById("btn-save-event").addEventListener("click", () => {
    const selectedDate = elDateSelector.value || getTodayISO();
    const dayData = ensureDayData(selectedDate);
    const id = document.getElementById("edit-event-id").value;
    const type = document.getElementById("edit-event-type").value;
    const time = document.getElementById("edit-event-time").value;

    if (!time) return alert("Informe um horário válido.");

    if (id) {
      const idx = dayData.events.findIndex((item) => item.id === id);
      if (idx !== -1) {
        dayData.events[idx].type = type;
        dayData.events[idx].time = time;
      }
      dayData.events.sort((a, b) => a.time.localeCompare(b.time));
      saveAll();
      renderAll();
    } else {
      addEvent(type, time, selectedDate);
    }

    document.getElementById("modal-event").classList.add("hidden");
  });

  document.getElementById("btn-delete-event").addEventListener("click", () => {
    const selectedDate = elDateSelector.value || getTodayISO();
    const dayData = ensureDayData(selectedDate);
    const id = document.getElementById("edit-event-id").value;
    dayData.events = dayData.events.filter((item) => item.id !== id);
    saveAll();
    renderAll();
    document.getElementById("modal-event").classList.add("hidden");
  });

  document.getElementById("btn-cancel-event").addEventListener("click", () => {
    document.getElementById("modal-event").classList.add("hidden");
  });

  // Perfil do empregado
 /*  document.getElementById("btn-open-profile").addEventListener("click", () => {
    document.getElementById("input-emp-name").value = profile.name || "";
    document.getElementById("input-emp-id").value = profile.id || "";
    document.getElementById("input-emp-unit").value = profile.unit || "";
    document.getElementById("modal-profile").classList.remove("hidden");
  });

  document.getElementById("btn-save-profile").addEventListener("click", () => {
    profile.name = document.getElementById("input-emp-name").value.trim();
    profile.id = document.getElementById("input-emp-id").value.trim();
    profile.unit = document.getElementById("input-emp-unit").value.trim();
    saveAll();
    document.getElementById("modal-profile").classList.add("hidden");
  });*/

  document.getElementById("btn-close-profile").addEventListener("click", () => {
    document.getElementById("modal-profile").classList.add("hidden");
  }); 
  function fillProfileModalInputs() {
    document.getElementById("input-emp-name").value = profile.name || "";
    document.getElementById("input-emp-id").value = profile.id || "";
    document.getElementById("input-emp-unit").value = profile.unit || "";
    document.getElementById("input-work-min").value = rules.workMin;
    document.getElementById("input-break-min").value = rules.breakMin;
    document.getElementById("input-pre-min").value = rules.preAlertMin;
  }

  document.getElementById("btn-open-profile").addEventListener("click", () => {
    fillProfileModalInputs();
    document.getElementById("modal-profile").classList.remove("hidden");
  });

  document.getElementById("btn-reset-rules").addEventListener("click", () => {
    document.getElementById("input-work-min").value = DEFAULT_RULES.workMin;
    document.getElementById("input-break-min").value = DEFAULT_RULES.breakMin;
    document.getElementById("input-pre-min").value = DEFAULT_RULES.preAlertMin;
  });

  document.getElementById("btn-save-profile").addEventListener("click", () => {
    const workVal = parseInt(document.getElementById("input-work-min").value, 10);
    const breakVal = parseInt(document.getElementById("input-break-min").value, 10);
    const preVal = parseInt(document.getElementById("input-pre-min").value, 10);

    if (isNaN(workVal) || workVal < 1 || isNaN(breakVal) || breakVal < 1 || isNaN(preVal) || preVal < 0) {
      return alert("Informe números inteiros válidos (atividade e pausa >= 1; pré-alerta >= 0).");
    }

    profile.name = document.getElementById("input-emp-name").value.trim();
    profile.id = document.getElementById("input-emp-id").value.trim();
    profile.unit = document.getElementById("input-emp-unit").value.trim();

    rules.workMin = workVal;
    rules.breakMin = breakVal;
    rules.preAlertMin = preVal;

    // Se houver uma sessão ativa ainda sem alerta disparado, ajusta o alvo para o novo valor
    if (activeSession && !activeSession.mainAlertFired) {
      activeSession.targetSeconds = activeSession.status === "working"
        ? getWorkMinSeconds()
        : getBreakMinSeconds();
      activeSession.preAlertFired = false;
    }

    saveAll();
    updateTimerUI();
    document.getElementById("modal-profile").classList.add("hidden");
  });

  // =========================================================
  // LISTENERS PRINCIPAIS
  // =========================================================
  btnStartWork.addEventListener("click", startWork);
  btnStartBreak.addEventListener("click", startBreak);
  btnEndBreak.addEventListener("click", endBreak);
  btnExitWork.addEventListener("click", exitWork);
  btnSilence.addEventListener("click", stopContinuousAlert);

  btnSoundToggle.addEventListener("click", () => {
    soundEnabled = !soundEnabled;
    btnSoundToggle.textContent = soundEnabled ? "🔊" : "🔇";
    if (soundEnabled) playBeep(660, 0.15, 0.2);
  });

  document.querySelectorAll(".btn-snooze[data-min]").forEach((btn) => {
    btn.addEventListener("click", () => snoozeAlert(Number(btn.dataset.min)));
  });

  document.getElementById("btn-clear-day").addEventListener("click", clearSelectedDayRecords);

  document.getElementById("btn-snooze-custom").addEventListener("click", () => {
    const val = prompt("Adiar por quantos minutos?", "5");
    if (val !== null) snoozeAlert(Number(val));
  });

  // Abas
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
      document.querySelectorAll(".tab-content").forEach((c) => c.classList.remove("active"));
      btn.classList.add("active");
      document.getElementById(btn.dataset.tab).classList.add("active");
    });
  });

  const btnToggleRecords = document.getElementById("btn-toggle-records");
  const elRecordsPanel = document.getElementById("records-panel");
  const elToggleChevron = document.getElementById("btn-toggle-records-chevron");

  btnToggleRecords.addEventListener("click", () => {
    const isExpanded = btnToggleRecords.getAttribute("aria-expanded") === "true";
    const nextState = !isExpanded;
    btnToggleRecords.setAttribute("aria-expanded", String(nextState));
    elRecordsPanel.classList.toggle("hidden", !nextState);
    if (elToggleChevron) {
      elToggleChevron.textContent = nextState ? "▴" : "▾";
    }
    if (nextState) {
      renderAll();
    }
  });

  // Copiar relatório em texto
  document.getElementById("btn-copy-report").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(elPlainReport.textContent);
      alert("Relatório copiado para a área de transferência!");
    } catch {
      alert("Não foi possível copiar automaticamente. Selecione o texto manualmente.");
    }
  });

  // Exportar PDF oficial
  document.getElementById("btn-export-pdf").addEventListener("click", prepareAndPrintPDF);

  // Inicialização
  const todayISO = getTodayISO();
  elDateSelector.value = todayISO;
  elCurrentDateBadge.textContent = formatDateBR(todayISO);
  elDateSelector.addEventListener("change", renderAll);

  // Abre modal de perfil automaticamente no primeiro acesso se estiver vazio
  if (!profile.name && !profile.id) {
    document.getElementById("modal-profile").classList.remove("hidden");
  }

  updateTimerUI();
  renderAll();
  setInterval(updateTimerUI, 1000);
  registerServiceWorkerAndAskPermission();

 /*  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      updateTimerUI();
      renderAll();
    }
  }); */

  document.getElementById("btn-close-profile").addEventListener("click", () => {
    document.getElementById("modal-profile").classList.add("hidden");
  });

  document.getElementById("btn-diag-open").addEventListener("click", () => {
    renderDiagLog();
    document.getElementById("modal-diag").classList.remove("hidden");
  });

  document.getElementById("btn-diag-close").addEventListener("click", () => {
    document.getElementById("modal-diag").classList.add("hidden");
  });

  document.getElementById("btn-diag-clear").addEventListener("click", () => {
    diagEntries = [];
    localStorage.removeItem(STORAGE_KEY_DIAG);
    renderDiagLog();
  });

  document.getElementById("btn-diag-copy").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(diagEntries.join("\n"));
      alert("Log de diagnóstico copiado!");
    } catch {
      alert("Não foi possível copiar automaticamente.");
    }
  });

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.addEventListener("message", (event) => {
      if (event.data && event.data.type === "DIAG_LOG") {
        addDiagLog(event.data.text);
      }
    });
  }

  addDiagLog(`App iniciado (vis=${document.visibilityState}, perm=${"Notification" in window ? Notification.permission : "n/a"})`);

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      hiddenAtMs = Date.now();
      addDiagLog(`Visibilidade -> hidden (sessão=${activeSession ? activeSession.status : "nenhuma"})`);
    } else if (document.visibilityState === "visible") {
      const awaySec = hiddenAtMs ? ((Date.now() - hiddenAtMs) / 1000).toFixed(1) : "?";
      hiddenAtMs = null;
      addDiagLog(`Visibilidade -> visible (ausente por ${awaySec}s)`);
      lastTickPerf = performance.now();
      updateTimerUI();
      renderAll();
      if (!activeSession || !activeSession.mainAlertFired) {
        clearSystemNotifications("retorno ao app");
      }
    }
  });
})();