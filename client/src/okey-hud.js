// 3D Okey masası için ince DOM HUD (#okey-hud).
// Güvenlik kuralı: Hiçbir yerde innerHTML kullanılmaz; bütün metinler textContent ile yazılır.
import { isSoundMuted, toggleSoundMuted } from './okey-sound.js';

function soundLabel() {
  return isSoundMuted() ? 'Ses: Kapalı' : 'Ses: Açık';
}

export function createOkeyHUD({ onIntent }) {
  const hudEl = document.getElementById('okey-hud');
  let lastHudKey = '';

  function emit(intent) {
    onIntent?.(intent);
  }

  function makeBtn(label, className, onClick, disabled = false, title = '') {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.textContent = label;
    btn.disabled = disabled;
    if (title) btn.title = title;
    btn.addEventListener('click', onClick);
    return btn;
  }

  function update(vm) {
    if (!hudEl) return;
    if (!vm) {
      if (lastHudKey !== 'empty') {
        lastHudKey = 'empty';
        hudEl.className = 'hidden';
        hudEl.replaceChildren();
      }
      return;
    }

    const hudKey = `${vm.tableId ?? 0}:${vm.version}`;
    if (hudKey === lastHudKey) return;
    lastHudKey = hudKey;

    const visible = vm.phase === 'game' || vm.phase === 'spectate';
    if (!visible) {
      hudEl.className = 'hidden';
      hudEl.replaceChildren();
      return;
    }

    const spectator = vm.phase === 'spectate';
    hudEl.className = spectator ? 'hud-spectate' : 'hud-game';
    hudEl.replaceChildren();

    // --- 1) Üst orta durum çubuğu ---
    const topBar = document.createElement('div');
    topBar.className = 'okey-hud-top';

    const statusPill = document.createElement('div');
    statusPill.className = 'okey-status-pill';
    if (vm.statusVariant === 'my-turn') statusPill.classList.add('my-turn');
    else if (vm.statusVariant === 'away-wait') statusPill.classList.add('away-wait');
    statusPill.textContent = vm.statusText;
    topBar.appendChild(statusPill);

    const meta = document.createElement('div');
    meta.className = 'okey-hud-meta';

    const infoSpan = document.createElement('span');
    infoSpan.className = 'okey-hud-info';
    const tableTag = `Masa ${(vm.tableId ?? 0) + 1}`;
    const teamTag = vm.takimli ? ' · Takımlı' : '';
    infoSpan.textContent = `${tableTag}${teamTag} · ${vm.roundText} · Okey: ${vm.okeyText}`;
    meta.appendChild(infoSpan);

    if (vm.hasScorebook) {
      meta.appendChild(
        makeBtn(
          vm.scorebookCollapsed ? 'Defter' : 'Defteri Gizle',
          'okey-btn okey-hud-btn',
          () => emit({ type: 'toggleScorebook' })
        )
      );
    }

    // Taş sesleri aç/kapa (tercih localStorage'da; HUD yeniden çizilse de korunur)
    const soundBtn = makeBtn(soundLabel(), 'okey-btn okey-hud-btn', () => {
      toggleSoundMuted();
      soundBtn.textContent = soundLabel();
      soundBtn.setAttribute('aria-pressed', isSoundMuted() ? 'true' : 'false');
    });
    soundBtn.setAttribute('aria-pressed', isSoundMuted() ? 'true' : 'false');
    meta.appendChild(soundBtn);

    if (spectator) {
      meta.appendChild(
        makeBtn('İzlemeyi Kapat (Esc)', 'okey-btn okey-hud-btn', () =>
          emit({ type: 'stopSpectating' })
        )
      );
    } else {
      meta.appendChild(
        makeBtn('Kalk (Esc)', 'okey-btn okey-hud-btn', () => emit({ type: 'stand' }))
      );
    }

    topBar.appendChild(meta);
    hudEl.appendChild(topBar);

    // --- 2) Oyun Bitti (5 el tamamlandı) kartı ---
    if (vm.gameOver) {
      const card = document.createElement('div');
      card.className = 'okey-hud-gameover okey-gameover-banner';

      const gTitle = document.createElement('div');
      gTitle.className = 'okey-gameover-title';
      const elCount = vm.gameOver.elSayisi || 5;
      gTitle.textContent = `🏆 ${elCount} El Tamamlandı — Kazanan: ${vm.gameOver.winnerName}`;
      card.appendChild(gTitle);

      const ranks = document.createElement('div');
      ranks.className = 'okey-gameover-ranks';
      for (let i = 0; i < vm.gameOver.ranks.length; i++) {
        const r = vm.gameOver.ranks[i];
        const pill = document.createElement('span');
        pill.className = r.isWinner ? 'okey-rank-pill winner' : 'okey-rank-pill';
        pill.textContent = `${r.place}. ${r.name}: ${r.total}`;
        ranks.appendChild(pill);
      }
      card.appendChild(ranks);

      if (vm.gameOver.canRestart) {
        const restartControls = document.createElement('div');
        restartControls.className = 'okey-btn-group';

        const soloBtn = makeBtn(
          'Takımsız',
          vm.selectedTakimli ? 'okey-btn' : 'okey-btn okey-btn-gold',
          () => emit({ type: 'setTakimli', takimli: false })
        );
        soloBtn.setAttribute('aria-pressed', vm.selectedTakimli ? 'false' : 'true');
        restartControls.appendChild(soloBtn);

        const teamBtn = makeBtn(
          'Takımlı',
          vm.selectedTakimli ? 'okey-btn okey-btn-gold' : 'okey-btn',
          () => emit({ type: 'setTakimli', takimli: true })
        );
        teamBtn.setAttribute('aria-pressed', vm.selectedTakimli ? 'true' : 'false');
        restartControls.appendChild(teamBtn);

        restartControls.appendChild(
          makeBtn('Yeni Oyun Başlat', 'okey-btn okey-btn-primary', () =>
            emit({ type: 'restartGame' })
          )
        );
        card.appendChild(restartControls);
      }

      hudEl.appendChild(card);
    }

    // İzleyici modunda alt araç çubuğu yok
    if (spectator) return;

    // --- 3) Alt araç çubuğu ---
    const bottomBar = document.createElement('div');
    bottomBar.className = 'okey-hud-bottom';

    // Sol: sıralama ve seçim temizleme
    const leftGroup = document.createElement('div');
    leftGroup.className = 'okey-btn-group';
    leftGroup.appendChild(
      makeBtn('Seri diz', 'okey-btn', () => emit({ type: 'sortSeri' }))
    );
    leftGroup.appendChild(
      makeBtn('Çift diz', 'okey-btn', () => emit({ type: 'sortCift' }))
    );
    if (vm.selectedIds.size > 0) {
      leftGroup.appendChild(
        makeBtn(`Seçimi temizle (${vm.selectedIds.size})`, 'okey-btn', () =>
          emit({ type: 'clearSelection' })
        )
      );
    }
    bottomBar.appendChild(leftGroup);

    // Orta: Geri bırak / Grup yap / Aç / Yeni dizi
    const midGroup = document.createElement('div');
    midGroup.className = 'okey-btn-group';

    if (vm.canReturnLeft) {
      midGroup.appendChild(
        makeBtn('Geri Bırak (+101)', 'okey-btn okey-btn-danger', () =>
          emit({ type: 'returnLeft' })
        )
      );
    }

    if (!vm.myOpened) {
      midGroup.appendChild(
        makeBtn(
          'Grup yap',
          'okey-btn okey-btn-gold',
          () => emit({ type: 'createDraftGroup' }),
          vm.selectedIds.size < 2
        )
      );

      if (vm.draftSummaries.length > 0) {
        const tray = document.createElement('div');
        tray.className = 'okey-draft-tray';
        for (let i = 0; i < vm.draftSummaries.length; i++) {
          const item = vm.draftSummaries[i];
          const chip = document.createElement('span');
          chip.className = 'okey-draft-chip';

          const txt = document.createElement('span');
          txt.textContent = item.label;
          chip.appendChild(txt);

          const rem = document.createElement('button');
          rem.type = 'button';
          rem.className = 'okey-draft-remove';
          rem.textContent = '×';
          rem.title = 'Grubu boz';
          rem.addEventListener('click', () =>
            emit({ type: 'removeDraftGroup', index: item.index })
          );
          chip.appendChild(rem);
          tray.appendChild(chip);
        }
        midGroup.appendChild(tray);
      }

      const ev = vm.draftEval;
      if (ev && ev.mode !== 'empty') {
        const meter = document.createElement('span');
        meter.className = 'okey-live-meter';
        if (ev.mode === 'cift') {
          meter.textContent = ev.reason
            ? `Çift: ${ev.count}/5 · ${ev.reason}`
            : `Çift: ${ev.count}/5${ev.meetsThreshold ? ' ✓' : ''}`;
          if (ev.valid) meter.classList.add('ready');
          else if (ev.reason) meter.classList.add('warn');
        } else if (ev.mode === 'seri') {
          meter.textContent = ev.reason
            ? `Toplam: ${ev.total}/101 · ${ev.reason}`
            : `Toplam: ${ev.total}/101${ev.meetsThreshold ? ' ✓' : ''}`;
          if (ev.valid) meter.classList.add('ready');
          else if (ev.reason) meter.classList.add('warn');
        } else {
          meter.textContent = ev.reason || 'Geçersiz taslak';
          meter.classList.add('warn');
        }
        midGroup.appendChild(meter);
      } else if (vm.selectedPreview) {
        const preview = document.createElement('span');
        preview.className = 'okey-live-meter';
        preview.textContent = vm.selectedPreview;
        midGroup.appendChild(preview);
      }

      midGroup.appendChild(
        makeBtn(
          'Aç',
          'okey-btn okey-btn-primary',
          () => emit({ type: 'openMelds' }),
          !(vm.canPlay && ev && ev.valid)
        )
      );
    } else {
      if (vm.myOpenType === 'SeriVeyaPer') {
        midGroup.appendChild(
          makeBtn(
            'Yeni dizi',
            'okey-btn okey-btn-primary',
            () => emit({ type: 'newMeld' }),
            !(vm.canPlay && vm.selectedIds.size >= 3)
          )
        );
      }
      const tip = document.createElement('span');
      tip.className = 'okey-hud-tip';
      tip.textContent = vm.canPlay
        ? 'İşle: taşı masadaki diziye sürükle veya seçip tıkla'
        : 'Sıra sende değil';
      midGroup.appendChild(tip);
    }

    bottomBar.appendChild(midGroup);

    // Sağ: hamle ipucu (atma artık sürükle-bırak; "Seçili Taşı At" düğmesi kaldırıldı)
    const rightGroup = document.createElement('div');
    rightGroup.className = 'okey-btn-group';
    const hint = document.createElement('span');
    hint.className = 'okey-hud-tip';
    if (vm.canDraw) {
      hint.textContent = vm.canTakeLeft
        ? 'Desteden ya da soldaki yığından taşı ıstakana sürükle'
        : 'Desteden taşı ıstakana sürükle';
    } else if (vm.canPlay) {
      hint.textContent = 'Atmak için taşı sağdaki AT alanına sürükle (çift tık da olur)';
    } else {
      hint.textContent = '';
    }
    if (hint.textContent) {
      rightGroup.appendChild(hint);
      bottomBar.appendChild(rightGroup);
    }

    hudEl.appendChild(bottomBar);
  }

  return { update };
}
