/* ربط محرك Tilawa (@tilawa/core 1.x) بصفحة المراجعة.
   المحرك بيسمع على الجهاز نفسه، ويبعت مكان القارئ (سورة، آية، كلمة) والأخطاء المؤكدة.
   الملف ده بيحوّل ده لحالة كل كلمة في النطاق: hidden | ok | shown | err | skip.
   الموديل: CC BY 4.0 (Tilawa، من tlog وQUA). الكود: MIT. */
(function (root) {
  'use strict';

  const BUNDLE = 'vendor/tilawa-web.js?v=1.0.0-rc.1';
  const KIND = { wrong_word: 'كلمة غلط', omitted_word: 'كلمة ناقصة', added_word: 'كلمة زيادة', skipped_passage: 'تخطّي جزء' };
  // وضع البوابة: الصفحة متتخطّاش كلمة. تقف عند أول كلمة مش متأكدين منها لحد ما تتقال صح أو تتكشف.
  const CONF = 0.5;      // أقل ثقة لمرشح غير مقفول (تقديري)
  const MAX_STEP = 3;    // أقصى عدد كلمات يتكشف في حدث واحد (المحرك ممكن يبعت أكتر من كلمة مرة واحدة)
  const PULLBACK = 3;
  // المحرك بيعتبر الكلمة «آخر كلمة اتقالت» من أول ما يسمع بدايتها. فالكلمة متتكشفش غير لما:
  // يبدأ اللي بعدها، أو يعدّي SETTLE_MS على نفس الكلمة (القارئ خلّصها ووقف). تقديري.
  const SETTLE_MS = 1200;  // آخر كلمة في الآية أو في الورد: تظهر لو القارئ وقف عندها المدة دي
  // أي كلمة تانية: تظهر لو القارئ وقف عندها PAUSE_MS والمحرك ماسك المكان وواثق فيها (عشان ميحسش إنها هنّجت).
  // لو طلعت غلط بعد كده، المحرك بيأكد لما اللي بعدها يبدأ والصفحة بترجع لها (PULLBACK). الأرقام تقديرية.
  const PAUSE_MS = 1000, PAUSE_CONF = 0.75;
  // الكلمة متتكشفش غير لما اللي بعدها يبدأ، وبعدها نستنى GRACE_MS: المحرك بيشك في الكلمة الغلط
  // ساعة ما الكلمة اللي بعدها تبدأ، فلو شك فيها في المهلة دي الصفحة تقف عندها. تقديري.
  const GRACE_MS = 350;
  const STOP_ON = { wrong_word: 1, omitted_word: 1, skipped_passage: 1 };    // لو خطأ اتأكد على كلمة ظهرت من شوية، نرجع لها ونخبّي اللي بعدها
  let libP = null, tilawaP = null;
  function lib() { return libP || (libP = import(new URL(BUNDLE, document.baseURI).href).catch(e => { libP = null; throw e; })); }
  // ===== حجم الموديل وحماية من قفل الصفحة =====
  // الموديل الكامل (67.8 ميجا) بيقفل الصفحة على iPhone اللي ذاكرته 4 جيجا (اتبلّغ على iPhone 13):
  // Safari بيبيّن «A problem repeatedly occurred». المكتبة بتختار الكامل على أي iPhone فيه WebGPU.
  // الحل: الموبايل دايماً على lite (24.6 ميجا، PER 5.74% مقابل 4.82% حسب manifest المكتبة).
  const TIER_KEY = 'anees_engine_tier', BOOT_KEY = 'anees_engine_boot', BOOT_TTL = 30 * 60 * 1000;
  const ls = { get(k) { try { return localStorage.getItem(k); } catch (_) { return null; } },
               set(k, v) { try { localStorage.setItem(k, v); } catch (_) {} },
               del(k) { try { localStorage.removeItem(k); } catch (_) {} } };
  function isMobile() {
    const n = root.navigator || {};
    return !!((n.userAgentData && n.userAgentData.mobile) || /Android|iPhone|iPad|iPod|Mobile/i.test(n.userAgent || '') ||
      (/Macintosh/.test(n.userAgent || '') && n.maxTouchPoints > 1));
  }
  function pickTier() {
    const o = ls.get(TIER_KEY); if (o === 'lite' || o === 'full') return o;
    const n = root.navigator || {};
    return isMobile() || (typeof n.deviceMemory === 'number' && n.deviceMemory < 4) ? 'lite' : 'full';
  }
  // علامة «المحرك شغال»: بتتشال لما الصفحة تتقفل عادي. لو لقيناها عند الفتح يبقى الصفحة اتقفلت غصب
  function lastBoot() { try { const b = JSON.parse(ls.get(BOOT_KEY) || 'null'); return b && Date.now() - b.t < BOOT_TTL ? b : null; } catch (_) { return null; } }
  let bootTier = null;
  function markBoot() { if (bootTier) ls.set(BOOT_KEY, JSON.stringify({ tier: bootTier, t: Date.now() })); }
  function clearBoot() { ls.del(BOOT_KEY); }
  if (root.addEventListener) {
    root.addEventListener('pagehide', clearBoot);
    if (root.document) root.document.addEventListener('visibilitychange', () => { root.document.hidden ? clearBoot() : markBoot(); });
  }
  function engine(onProgress, opts) {
    if (!tilawaP) {
      let tier = pickTier();
      const prev = lastBoot();
      if (prev && !(opts && opts.force)) {
        if (prev.tier === 'full') { tier = 'lite'; ls.set(TIER_KEY, 'lite'); }
        else { const e = new Error('crashed'); e.code = 'crashed'; return Promise.reject(e); }
      }
      bootTier = tier; markBoot();
      tilawaP = lib().then(m => m.createTilawa({ onProgress, tier })).catch(e => { tilawaP = null; bootTier = null; clearBoot(); throw e; });
    }
    return tilawaP;
  }

  /* حالة النطاق: مستقلة عن المحرك عشان تتختبر لوحدها */
  function createTrack(n) {
    const status = new Array(n).fill('hidden'); // hidden | ok | shown | err
    const stats = { ok: 0, wrong: 0, shown: 0, accepted: 0 };
    const sus = new Set();
    const opened = new Set(); // للتوافق مع العرض: كلمات غلط ظاهرة بالأحمر
    let pos = 0, lastErr = null;

    function set(i, s) {
      const old = status[i]; if (old === s) return;
      if (old === 'ok') stats.ok--; if (s === 'ok') stats.ok++;
      status[i] = s;
    }
    const gated = () => pos < n && status[pos] === 'err';

    // المحرك سمع لحد الكلمة k
    function heard(k) {
      if (k < pos || pos >= n) return false;
      if (k === pos) { set(pos, 'ok'); if (lastErr && lastErr.k === pos) lastErr = null; sus.delete(pos); pos++; return true; }
      if (gated()) return false;               // واقفين: لازم الكلمة الحالية الأول
      if (k - pos > MAX_STEP) return gate('الكلمة دي مش واضحة');
      for (let i = pos; i <= k; i++) { set(i, 'ok'); sus.delete(i); }
      pos = k + 1; return true;
    }
    // القارئ عدّى الكلمة الحالية من غير ما تتسمع صح
    function gate(kind) {
      if (pos >= n) return false;
      if (status[pos] !== 'err') { set(pos, 'err'); stats.wrong++; }
      lastErr = { k: pos, kind };
      return true;
    }
    // خطأ مؤكد من المحرك على كلمة k
    function mistake(k, kind) {
      if (k < 0) { lastErr = { k: -1, kind }; return lastErr; }
      if (k < pos) {
        if (pos - k > PULLBACK) return null;   // قديم، نتجاهله
        for (let i = k + 1; i < pos; i++) if (status[i] === 'ok') set(i, 'hidden');
        pos = k;
      }
      if (k > pos) k = pos;                    // البوابة عند أول كلمة مش محسومة
      gate(kind);
      return lastErr;
    }
    // المحرك رجع في شكّه (اتصلحت أو مش متأكد): الكلمة الواقفين عندها تتحسب صح
    function unflag(k) {
      if (!gated() || k !== pos) return false;
      set(pos, 'ok'); stats.wrong = Math.max(0, stats.wrong - 1); lastErr = null; sus.delete(pos); pos++;
      return true;
    }
    // «كنت صح»: الكلمة الواقفين عندها صح
    function accept() {
      if (!gated()) return null;
      const k = pos; set(k, 'ok'); stats.wrong = Math.max(0, stats.wrong - 1); stats.accepted++; lastErr = null; pos++;
      return k;
    }
    // «أظهر الكلمة»: تتكشف الكلمة الحالية ونكمل
    function reveal() {
      if (pos >= n) return null;
      const k = pos;
      if (status[k] === 'err') { opened.add(k); stats.shown++; }
      else { set(k, 'shown'); stats.shown++; }
      if (lastErr && lastErr.k === k) lastErr = null;
      sus.delete(k); pos++;
      return k;
    }
    // حفظ واسترجاع (التقدم بيتحفظ طول اليوم)
    const CODE = { hidden: 'h', ok: 'o', shown: 's', err: 'e' }, DECODE = { h: 'hidden', o: 'ok', s: 'shown', e: 'err' };
    function snapshot() { return { s: status.map(x => CODE[x] || 'h').join(''), pos, opened: [...opened], stats: { ...stats } }; }
    function restore(o) {
      if (!o || typeof o.s !== 'string' || o.s.length !== n) return false;
      for (let i = 0; i < n; i++) status[i] = DECODE[o.s[i]] || 'hidden';
      pos = Math.max(0, Math.min(n, o.pos | 0));
      opened.clear(); (o.opened || []).forEach(i => opened.add(i));
      Object.assign(stats, o.stats || {});
      lastErr = pos < n && status[pos] === 'err' ? { k: pos, kind: KIND.wrong_word } : null;
      return true;
    }
    return { status, stats, sus, opened, heard, gate, mistake, accept, reveal, unflag, snapshot, restore,
      get pos() { return pos; }, get done() { return pos >= n; }, get gated() { return gated(); }, get lastErr() { return lastErr; } };
  }

  /* refs[i] = {s, a, w} لكل كلمة في النطاق بالترتيب (w من 1) */
  function createReciter(refs, ui) {
    const n = refs.length;
    const track = createTrack(n);
    const key = (s, a, w) => s + ':' + a + ':' + w;
    const map = new Map(refs.map((r, i) => [key(r.s, r.a, r.w), i]));
    const at = (ref) => (ref ? (map.has(key(ref.surah, ref.ayah, ref.word)) ? map.get(key(ref.surah, ref.ayah, ref.word)) : -1) : -1);

    // النطاق ممكن يعدّي على أكتر من سورة، والمحرك بياخد سورة واحدة في الجلسة
    const segs = [];
    refs.forEach((r, i) => { const L = segs[segs.length - 1]; if (L && L.s === r.s) L.end = i; else segs.push({ s: r.s, start: i, end: i }); });

    let tilawa = null, session = null, mic = null, want = false, busy = false, seg = -1;
    const log = [];

    function segOf(i) { return segs.findIndex(g => i >= g.start && i <= g.end); }

    async function openSegment() {
      const i = Math.min(track.pos, n - 1); seg = segOf(i); const g = segs[seg];
      const passage = { surah: g.s, fromAyah: refs[i].a, toAyah: refs[g.end].a };
      session = tilawa.startMemorization(passage, { confirm: { after: 'next-word' } });
      session.subscribe(onEvent);
      mic = await tilawa.listen(session);
    }
    async function closeSegment() {
      const m = mic; mic = null; session = null;
      if (m) { try { await m.stop(); } catch (_) {} }
    }

    let head = -1, headTimer = null, pendTo = -1, pendTimer = null, headSure = false;
    function afterMove() {
      if (track.done) { stop(); ui.done && ui.done(); return; }
      if (want && segs[seg] && track.pos > segs[seg].end) nextSegment();
    }
    function clearTimers() { clearTimeout(headTimer); headTimer = null; clearTimeout(pendTimer); pendTimer = null; pendTo = -1; }
    // آخر كلمة في الآية أو في النطاق: مفيش كلمة بعدها قريب تأكدها
    function isEnd(k) { const r = refs[k], nx = refs[k + 1]; return !nx || nx.a !== r.a || nx.s !== r.s; }
    function settle() {
      headTimer = null;
      if (head < 0 || head !== track.pos || track.gated || track.sus.has(head)) return;
      if (!isEnd(head) && !headSure) return;              // في نص الآية: لازم المحرك يكون واثق
      if (track.heard(head)) { ui.render(); afterMove(); }
    }
    // sure: آخر حدث كان مقفول على الكلمة دي بثقة عالية
    function setHead(k, sure) {
      if (k === head) { if (sure && !headSure) { headSure = true; if (!headTimer) headTimer = setTimeout(settle, PAUSE_MS); } return; }
      head = k; headSure = !!sure; clearTimeout(headTimer);
      headTimer = setTimeout(settle, isEnd(k) ? SETTLE_MS : PAUSE_MS);
    }
    // نوقف عند الكلمة k: اللي قبلها يظهر، وهي تتعلّم غلط
    function stopAt(k, kind) {
      clearTimers();
      if (k > track.pos) track.heard(k - 1);
      if (k !== track.pos) return false;
      track.gate(kind);
      ui.render(); const L = track.lastErr; if (L) ui.mistake && ui.mistake(L);
      return true;
    }
    // الكلمات لحد j خلصت (اللي بعدها بدأ): نستنى المهلة، ولو مفيش شك نكشفها
    function flushPending() {
      pendTimer = null;
      const upto = pendTo; pendTo = -1;
      if (track.gated || upto < track.pos) return;
      for (let i = track.pos; i <= upto; i++) if (track.sus.has(i)) { stopAt(i, KIND.wrong_word); return; }
      if (track.heard(upto)) { ui.render(); afterMove(); }
    }
    function schedule(j) { pendTo = Math.max(pendTo, j); if (!pendTimer) pendTimer = setTimeout(flushPending, GRACE_MS); }

    function onEvent(e) {
      if (e.type === 'position') {
        ui.trace && ui.trace(e, e.observed[0] ? at(e.observed[0].word) : -1);
        if (e.state === 'lost' || !e.observed[0] || track.done) return;
        const locked = e.state === 'locked';
        let moved = false;
        for (const c of e.observed.slice(0, locked ? 1 : 3)) {
          const k = at(c.word);
          if (k < track.pos) continue;
          if (!locked && c.confidence < CONF) continue;
          if (!locked && k > track.pos + 1) continue;      // قبل القفل: الكلمة الحالية أو اللي بعدها بس
          const p = track.pos;
          if (track.gated) {
            if (k === p) moved = track.heard(k);           // صلّح الكلمة الغلط: تظهر على طول
          } else if (k === p) {
            setHead(k, locked && c.confidence >= PAUSE_CONF);   // بينطقها دلوقتي: نستنى اللي بعدها أو وقفة
          } else if (locked && k - p > MAX_STEP + 1) {
            moved = stopAt(p, 'الكلمة دي مش واضحة');
          } else {
            schedule(k - 1); setHead(k, locked && c.confidence >= PAUSE_CONF);   // بدأ الكلمة k: اللي قبلها يظهروا بعد المهلة
          }
          if (moved || locked) break;
        }
        if (moved) ui.render();
        afterMove();
      } else if (e.type === 'checker') {
        const k = at(e.location);
        const kind = KIND[e.errorClass] || e.errorClass;
        if (e.state === 'suspected') {
          if (k < 0) return;
          track.sus.add(k);
          // شك في كلمة لسه مكشفتش: الصفحة تقف عندها على طول
          if (STOP_ON[e.errorClass] && k >= track.pos && k <= track.pos + MAX_STEP && !track.gated) stopAt(k, kind);
          ui.render(); return;
        }
        if (e.state === 'resolved' || e.state === 'uncertain') {
          track.sus.delete(k);
          if (track.unflag(k)) { ui.render(); afterMove(); return; }
          ui.render(); return;
        }
        // confirmed
        clearTimers();
        const already = track.gated ? track.pos : -1;     // واقفين عندها من الشك: التنبيه والصوت طلعوا خلاص
        const err = e.errorClass === 'added_word' ? { k: -1, kind } : track.mistake(k, kind);
        if (err) {
          log.push({ word: k >= 0 ? ui.wordText(k) : '—', kind, expected: e.expected || '', observed: e.observed || '', conf: e.confidence });
          if (err.k < 0 || err.k !== already) ui.mistake && ui.mistake(err);
        }
        ui.render();
      }
    }
    async function nextSegment() {
      if (busy) return; busy = true;
      try { await closeSegment(); if (want && !track.done) await openSegment(); } catch (err) { fail(err); } finally { busy = false; }
    }

    function fail(err) {
      want = false; ui.mic(false);
      const r = err && err.reason;
      if (r === 'denied') ui.status('المايك مش مسموح. فعّل الإذن من إعدادات المتصفح.');
      else if (r === 'unavailable') ui.status('مفيش مايك متاح، يمكن تطبيق تاني ماسكه.');
      else if (r === 'insecure-context') ui.status('المايك محتاج https.');
      else if (err && err.name === 'TilawaLoadError') ui.status('تعذّر تحميل المحرك. اتأكد من الإنترنت أول مرة.');
      else if (err && err.name === 'TypeError') ui.status('تعذّر تحميل المحرك. اتأكد من النت واضغط المايك تاني.');
      else ui.status('خطأ في المحرك: ' + ((err && err.message) || err));
    }

    async function start() {
      if (want || busy || track.done) return;
      want = true; busy = true;
      try {
        if (!tilawa) tilawa = await engine(ui.progress || (() => {}));
        if (!want) return;
        await openSegment();
        ui.mic(true);                                       // الأنيميشن بيبدأ بس لما المايك يشتغل فعلًا
        ui.listening && ui.listening();
      } catch (err) { fail(err); }
      finally { busy = false; }
    }
    async function stop() {
      want = false; ui.mic(false); clearTimers(); head = -1;
      await closeSegment();
    }
    // بعد «أظهر الكلمة» أو «كنت صح» ممكن نكون عدّينا آخر السورة
    function after() { ui.render(); if (track.done) { stop(); ui.done && ui.done(); return; } if (want && segs[seg] && track.pos > segs[seg].end) nextSegment(); }

    return {
      track, log, start, stop,
      get listening() { return want; },
      reveal() { const i = track.reveal(); after(); return i; },
      accept() { const i = track.accept(); ui.render(); return i; },
      info() { return tilawa ? tilawa.model : null; },
      restore(o) { const ok = track.restore(o); if (ok) ui.render(); return ok; },
    };
  }

  // تحميل المحرك مسبقًا (شاشة التحميل)
  function preload(onProgress, opts) { return engine(onProgress, opts); }
  const api = { createTrack, createReciter, preload, KIND };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.LabRecite = api;
})(typeof window !== 'undefined' ? window : globalThis);
