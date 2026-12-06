/* Gallery and export controls added alongside the original features. */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  let gallery = [], busy = false, exporter;
  function galleryPreview() {
    const host = $('journalGalleryPreview'); if (!host) return;
    host.replaceChildren(...gallery.map((item, index) => {
      const figure = document.createElement('figure'), media = document.createElement(item.type.startsWith('video/') ? 'video' : 'img');
      media.src = item.url;
      if (media.tagName === 'VIDEO') { media.controls = true; media.preload = 'metadata'; media.playsInline = true; }
      else { media.alt = item.name; media.loading = 'lazy'; media.decoding = 'async'; }
      const caption = document.createElement('figcaption'); caption.textContent = item.name;
      const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'text-btn'; remove.textContent = 'Remove attachment';
      remove.addEventListener('click', () => { gallery.splice(index, 1); galleryPreview(); });
      figure.append(media, caption, remove); return figure;
    }));
  }
  function renderGallery() {
    const rows = [...($('journalList')?.querySelectorAll('.entry-item') || [])];
    const entries = state.journal.slice().reverse();
    rows.forEach((node, index) => {
      const item = entries[index], content = node.firstElementChild;
      if (!content || !item?.media?.length || content.querySelector('.journal-saved-gallery')) return;
      const box = document.createElement('div'); box.className = 'journal-saved-gallery';
      for (const file of item.media) {
        if (!/^https?:\/\//.test(file.url || '') || !/^(image|video)\//.test(file.type || '')) continue;
        const tag = document.createElement(file.type.startsWith('video/') ? 'video' : 'img'); tag.src = file.url;
        if (tag.tagName === 'VIDEO') { tag.controls = true; tag.preload = 'none'; tag.playsInline = true; }
        else { tag.alt = file.name || 'Journal photo'; tag.loading = 'lazy'; tag.decoding = 'async'; }
        box.append(tag);
      }
      content.append(box);
    });
  }
  function init() {
    const getOriginal = window.getJournalMediaPayload;
    window.getJournalMediaPayload = () => ({ ...(getOriginal?.() || {}), media: gallery.slice() });
    const resetOriginal = window.resetJournalMedia;
    window.resetJournalMedia = () => { resetOriginal?.(); gallery = []; galleryPreview(); };
    $('openJournalGallery')?.addEventListener('click', () => { if (!busy) $('journalGallery').click(); });
    $('journalGallery')?.addEventListener('change', async event => {
      if (busy) return;
      const files = [...event.target.files]; if (!files.length) return;
      const status = $('journalGalleryStatus'), save = $('saveJournal');
      busy = true; save.disabled = true; event.target.disabled = true;
      try {
        if (!client) throw new Error('Connect to your cloud before uploading.');
        if (gallery.length + files.length > 10) throw new Error('Choose up to 10 gallery files per entry.');
        for (const file of files) {
          if (!/^(image\/(jpeg|png|webp|gif|heic|heif)|video\/(mp4|webm|quicktime|ogg))$/.test(file.type)) throw new Error(`${file.name}: choose a supported photo or MP4, WebM, MOV video.`);
          if (!file.size || file.size > 25 * 1024 * 1024) throw new Error(`${file.name}: choose a file under 25 MB.`);
        }
        for (const [index, file] of files.entries()) {
          status.textContent = `Uploading ${index + 1} of ${files.length}: ${file.name}…`;
          const ext = file.name.match(/\.([a-z0-9]{1,8})$/i)?.[1]?.toLowerCase() || 'bin';
          const path = `${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}.${ext}`;
          const { error } = await client.storage.from('moncy-media').upload(path, file, { contentType: file.type, cacheControl: '31536000', upsert: false });
          if (error) {
            const detail = String(error.message || '');
            const reason = /bucket.*not.*found/i.test(detail) ? 'Gallery storage has not been enabled yet. The site owner needs to complete the media storage setup.' : /row.level|policy|unauthorized|permission/i.test(detail) ? 'Gallery storage is not allowing uploads. The site owner needs to check upload permissions.' : 'The upload could not finish. Check your connection and try again.';
            throw new Error(reason + ' Your journal draft and attached files are kept.');
          }
          const { data } = client.storage.from('moncy-media').getPublicUrl(path);
          gallery.push({ id: crypto.randomUUID(), name: file.name, type: file.type, size: file.size, path, url: data.publicUrl, uploadedAt: new Date().toISOString() });
          galleryPreview();
        }
        status.textContent = 'Attached. Save the journal entry to keep these files with your thoughts. Original files are preserved.';
      } catch (error) { status.textContent = error.message; toast('Upload could not finish. See the message below the gallery controls.'); }
      finally { busy = false; save.disabled = false; event.target.disabled = false; event.target.value = ''; }
    });
    const originalRender = window.renderAll;
    window.renderAll = function () { originalRender.apply(this, arguments); renderGallery(); };
    renderGallery();
    async function exportData(kind) {
      const status = $('recordsExportStatus'), buttons = [$('exportWellnessExcel'), $('technicalFlush')];
      buttons.forEach(button => button.disabled = true); status.textContent = 'Preparing your download…';
      try {
        exporter ||= new Promise((resolve, reject) => { const script = document.createElement('script'); script.src = 'records-export.js'; script.onload = resolve; script.onerror = () => reject(new Error('Could not load export tools. Please retry.')); document.head.append(script); });
        await exporter;
        await window.MoncyExport.download(kind, structuredClone(state), text => status.textContent = text);
        status.textContent = 'Download prepared. Your website data has been kept.';
      } catch (error) { exporter = null; status.textContent = error.message || 'Could not prepare your download.'; }
      finally { buttons.forEach(button => button.disabled = false); }
    }
    $('exportWellnessExcel')?.addEventListener('click', () => exportData('excel'));
    $('technicalFlush')?.addEventListener('click', () => exportData('zip'));
    // Animate only a newly selected view, never long lists on every pointer move.
    let lastView = '';
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const animateView = () => {
      const view = document.querySelector('.view.active-view');
      if (!view || view.id === lastView) return; lastView = view.id;
      if (!motion.matches) view.animate([{ opacity: .25, transform: 'translateY(10px)' }, { opacity: 1, transform: 'translateY(0)' }], { duration: 440, easing: 'cubic-bezier(.16,1,.3,1)' });
    };
    new MutationObserver(animateView).observe(document.querySelector('.main-area'), { subtree: true, attributes: true, attributeFilter: ['class'] });
    animateView();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();

