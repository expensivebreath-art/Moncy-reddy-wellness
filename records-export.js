/* Export dependencies load only after a download is requested. */
(function () {
  'use strict';
  const R = window.MoncyRecords, libraries = new Map();
  function load(src) {
    if (!libraries.has(src)) libraries.set(src, new Promise((resolve, reject) => {
      const script = document.createElement('script'); script.src = src;
      script.onload = resolve; script.onerror = () => { libraries.delete(src); script.remove(); reject(new Error('Download tools could not load. Please retry.')); };
      document.head.append(script);
    }));
    return libraries.get(src);
  }
  const label = key => key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[._]/g, ' ').replace(/^./, x => x.toUpperCase());
  function metadata(exportedAt) {
    return [
      { field: 'Exported at (UTC)', value: exportedAt },
      { field: 'Export display time zone', value: Intl.DateTimeFormat().resolvedOptions().timeZone },
      { field: 'Record timestamps', value: 'createdAt / at are UTC ISO timestamps. Event dates and scheduled times are kept separately. Older missing timestamps are not invented.' },
      { field: 'Media', value: 'Binary attachments are in the technical flush ZIP, with a manifest. Excel contains references and metadata.' },
      { field: 'Website activity', value: 'Only this browser, from installation of this update. pagehide can mean closing, navigation, reload, or caching. A missing close time is unknown, not zero.' },
      { field: 'Activity persistence', value: window.MoncyActivity?.warning || 'Browser-local storage. Clearing website data removes local activity history.' },
      { field: 'Data preservation', value: 'This export does not delete, reset, or modify wellness data.' }
    ];
  }
  function workbook(groups, info) {
    const book = XLSX.utils.book_new(), used = new Set(), longText = [];
    function sheetName(title) {
      const base = title.replace(/[\\/?*\[\]:]/g, ' ').slice(0, 31) || 'Data';
      let name = base, n = 1;
      while (used.has(name.toLowerCase())) name = base.slice(0, 26) + ' ' + (++n);
      used.add(name.toLowerCase()); return name;
    }
    function add(title, rows) {
      const name = sheetName(title), columns = [...new Set(rows.flatMap(row => Object.keys(row)))];
      if (!columns.length) columns.push('Status');
      const values = rows.length ? rows.map((row, index) => columns.map(key => {
        const value = row[key];
        if (typeof value === 'number' || typeof value === 'boolean') return value;
        const text = R.printable(value);
        if (text.length <= 32000) return text;
        const reference = `${name} / row ${index + 2} / ${key}`;
        for (let start = 0, part = 1; start < text.length; start += 30000, part++) longText.push({ reference, part, text: text.slice(start, start + 30000) });
        return `Complete text in Long text: ${reference}`;
      })) : [['No entries recorded']];
      const sheet = XLSX.utils.aoa_to_sheet([columns.map(label), ...values]);
      sheet['!cols'] = columns.map(key => ({ wch: /body|text|note|value|influence|instructions/i.test(key) ? 60 : /at$|date|time|url/i.test(key) ? 26 : 22 }));
      sheet['!autofilter'] = { ref: XLSX.utils.encode_range({ r: 0, c: 0 }, { r: values.length, c: columns.length - 1 }) };
      XLSX.utils.book_append_sheet(book, sheet, name);
    }
    add('Export information', info);
    for (const group of groups) add(group.title, group.rows);
    if (longText.length) add('Long text', longText.slice());
    book.Props = { Title: 'Moncy Reddy Wellness', Subject: 'Organized wellness export', Author: 'Moncy Reddy Wellness' };
    return book;
  }
  function activityGroups(sessions) {
    return [
      { title: 'Website sessions', rows: sessions.map(({ events, ...session }) => session) },
      { title: 'Website events', rows: sessions.flatMap(session => (session.events || []).map(event => ({ sessionId: session.id, ...event, timeZone: session.timeZone }))) }
    ];
  }
  function documentDefinition(groups, files, info) {
    const content = [
      { text: 'MONCY REDDY WELLNESS', style: 'eyebrow' },
      { text: 'Your wellness overview', style: 'title' },
      { text: 'A complete, organized copy of the saved space', color: '#846475', margin: [0, 0, 0, 20] },
      ...info.map(row => ({ text: [{ text: label(row.field) + ': ', bold: true }, row.value], fontSize: 9, margin: [0, 0, 0, 6] })),
      { text: 'At a glance', style: 'heading' },
      { table: { widths: ['*', 65], headerRows: 1, body: [[{ text: 'Section', bold: true }, { text: 'Records', bold: true }], ...groups.map(g => [g.title, String(g.rows.length)])] }, layout: 'lightHorizontalLines', margin: [0, 0, 0, 18] }
    ];
    for (const group of groups) {
      content.push({ text: group.title, style: 'heading' });
      if (!group.rows.length) content.push({ text: 'No entries recorded.', color: '#846475', margin: [0, 0, 0, 12] });
      for (const [index, row] of group.rows.entries()) {
        content.push({ text: `${index + 1}. ${R.printable(row.title || row.name || row.date || row.field || 'Entry')}`, style: 'record', headlineLevel: 2 });
        for (const [key, value] of Object.entries(row)) {
          if (value == null || value === '') continue;
          content.push({ text: [{ text: label(key) + ': ', bold: true }, R.printable(value)], margin: [0, 0, 0, 5] });
        }
        content.push({ text: ' ', fontSize: 5 });
      }
    }
    content.push({ text: 'Photos, videos and voice notes', style: 'heading' });
    if (!files.length) content.push({ text: 'No uploaded attachments recorded.' });
    for (const file of files) {
      content.push({ text: file.file, bold: true, margin: [0, 8, 0, 4] });
      content.push({ text: `${file.type} · ${file.references.join(', ')}\nThe original file is included in the ZIP.`, fontSize: 9, color: '#846475' });
      if (file.preview) content.push({ image: file.preview, fit: [440, 240], margin: [0, 8, 0, 12] });
    }
    return {
      info: { title: 'Moncy Reddy Wellness — full overview', author: 'Moncy Reddy Wellness' },
      pageSize: 'A4', pageMargins: [42, 44, 42, 44], defaultStyle: { font: 'Roboto', fontSize: 10, lineHeight: 1.3, color: '#3e2a35' },
      styles: { title: { fontSize: 29, bold: true, color: '#783c5d', margin: [0, 10, 0, 8] }, eyebrow: { fontSize: 9, characterSpacing: 1.5, color: '#a56485' }, heading: { fontSize: 18, bold: true, color: '#783c5d', margin: [0, 18, 0, 10], headlineLevel: 1 }, record: { fontSize: 11, bold: true, margin: [0, 10, 0, 6] } },
      footer: (page, total) => ({ text: `Moncy Reddy Wellness  ·  ${page} / ${total}`, alignment: 'center', fontSize: 8, color: '#846475' }),
      pageBreakBefore: (current, following) => current.headlineLevel === 1 && !following.length,
      content
    };
  }
  function imagePreview(blob) {
    return new Promise(resolve => {
      const image = new Image(), url = URL.createObjectURL(blob);
      image.onload = () => {
        try {
          const scale = Math.min(1, 1000 / Math.max(image.naturalWidth, image.naturalHeight)), canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(image.naturalWidth * scale)); canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
          const ctx = canvas.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height); ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/jpeg', .8));
        } catch (_) { resolve(null); }
        URL.revokeObjectURL(url);
      };
      image.onerror = () => { URL.revokeObjectURL(url); resolve(null); }; image.src = url;
    });
  }
  function save(blob, name) {
    const url = URL.createObjectURL(blob), link = document.createElement('a'); link.href = url; link.download = name; document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  async function makeArchive(snapshot, sessions, exportedAt, progress) {
    await load('https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js'); await load('https://cdn.jsdelivr.net/npm/pdfmake@0.2.20/build/pdfmake.min.js'); await load('https://cdn.jsdelivr.net/npm/pdfmake@0.2.20/build/vfs_fonts.js');
    const zip = new JSZip(), files = R.media(snapshot), groups = R.groups(snapshot), info = metadata(exportedAt);
    zip.file('wellness-backup.json', JSON.stringify({ format: 'moncy-wellness-backup', version: 1, exportedAt, state: snapshot }, null, 2));
    zip.file('wellness-records.xlsx', XLSX.write(workbook([...groups, { title: 'Media manifest', rows: files.map(({ url, ...file }) => ({ ...file, url: url.startsWith('data:') ? '[Embedded in backup JSON]' : url, references: file.references.join(', ') })) }], info), { bookType: 'xlsx', type: 'array', compression: true }));
    zip.file('website-activity.xlsx', XLSX.write(workbook(activityGroups(sessions), info), { bookType: 'xlsx', type: 'array', compression: true }));
    for (const [index, file] of files.entries()) {
      progress(`Collecting attachment ${index + 1} of ${files.length}…`);
      let response;
      try { response = await fetch(file.url, { signal: AbortSignal.timeout(60000) }); } catch (_) { throw new Error(`Could not download ${file.file}. No incomplete ZIP was downloaded. Check your connection and retry.`); }
      if (!response.ok) throw new Error(`Could not download ${file.file} (${response.status}). Please retry.`);
      const blob = await response.blob(); zip.file(file.file, new Uint8Array(await blob.arrayBuffer()), { compression: 'STORE' });
      if (file.type.startsWith('image/')) file.preview = await imagePreview(blob);
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    zip.file('media-manifest.json', JSON.stringify(files.map(({ preview, url, ...file }) => ({ ...file, source: url.startsWith('data:') ? 'Embedded attachment in wellness-backup.json' : url })), null, 2));
    progress('Preparing the complete PDF overview…');
    const definition = documentDefinition(groups, files, info);
    const pdf = await new Promise((resolve, reject) => {
      try { pdfMake.createPdf(definition).getBlob(resolve); } catch (error) { reject(error); }
    });
    zip.file('wellness-overview.pdf', pdf);
    zip.file('READ-ME.txt', 'Moncy Reddy Wellness — technical flush\n\nThis is a download only. No website data has been deleted.\n\nwellness-overview.pdf: full text by section, counts, and photo previews.\nwellness-records.xlsx: organized records, with long text continued on a dedicated sheet.\nwebsite-activity.xlsx: opens, visible/hidden events, page leaves, and last-active times from this browser since this update. Exact closing cannot be proven by a browser.\nwellness-backup.json: complete original state, including settings and old embedded attachments; import using the existing backup control. New gallery media references require their original storage URLs; originals are also in media/.\nmedia/: original saved attachments; filenames and source fields are in media-manifest.json. Video/audio playback is in the original files, not inside the PDF.\n\nOld entries without times remain marked as not recorded.\n');
    progress('Packing your ZIP…');
    return zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 3 }, streamFiles: true }, details => progress(`Packing your ZIP… ${Math.round(details.percent)}%`));
  }
  window.MoncyExport = {
    workbook, documentDefinition, activityGroups,
    async download(kind, snapshot, progress) {
      await load('https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js');
      const exportedAt = new Date().toISOString(), stamp = exportedAt.replace(/[:.]/g, '-'), info = metadata(exportedAt);
      const sessions = await window.MoncyActivity.rows();
      if (kind === 'excel') {
        const files = R.media(snapshot);
        const book = workbook([...R.groups(snapshot), { title: 'Media manifest', rows: files.map(({ url, ...file }) => ({ ...file, url: url.startsWith('data:') ? '[Embedded attachment — use technical flush]' : url, references: file.references.join(', ') })) }, ...activityGroups(sessions)], info);
        save(new Blob([XLSX.write(book, { bookType: 'xlsx', type: 'array', compression: true })], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `moncy-wellness-${stamp}.xlsx`);
      } else save(await makeArchive(snapshot, sessions, exportedAt, progress), `moncy-technical-flush-${stamp}.zip`);
    }
  };
})();

