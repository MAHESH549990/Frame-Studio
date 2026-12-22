// One navigation tree for the editor, verification, planner and duplicate review.
window.studioNav = (() => {
  const shell = document.querySelector('.studio');
  const page = shell.dataset.page;
  const icons = {
    verify: '<rect x="5" y="4" width="14" height="17" rx="3"/><rect x="9" y="2" width="6" height="4" rx="1" fill="currentColor"/><path d="m8.5 13 2.5 2.5 5-5"/>',
    planner: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18M7 14h5m0 3h5"/>',
    catalog: '<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="8" cy="9" r="1.5"/><path d="m4 17 5-5 4 4 3-3 5 5"/>',
    edited: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="m6 16 4-4 3 2 4-4 2 3"/>',
    sequence: '<path d="M5 4v16m0-12h6m-6 8h6"/><rect x="11" y="5" width="9" height="6" rx="2"/><rect x="11" y="13" width="9" height="6" rx="2"/>',
    audit: '<path d="M16 4v-.5A1.5 1.5 0 0 0 14.5 2h-11A1.5 1.5 0 0 0 2 3.5v11A1.5 1.5 0 0 0 3.5 16H4"/><rect x="6" y="6" width="15" height="15" rx="3"/><circle cx="11" cy="11" r="1"/><path d="m7 19 4-4 2 2 4-5 4 4"/>',
    editor: '<path d="m3 21 5-1 12-12a2.8 2.8 0 0 0-4-4L4 16l-1 5Zm11-15 4 4M13 21h8"/>',
    library: '<path d="m12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5"/>',
    history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 9m0-6v6h6m3-3v6l4 2"/>',
    close: '<path d="m6 6 12 12M18 6 6 18"/>',
    menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
    panel: '<rect x="2.5" y="4" width="19" height="16" rx="3"/><path d="M9 4v16"/>',
    logo: '<path d="M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5M9.5 16V9h6m-6 3.5H14" stroke-width="2.2"/>',
    folder: '<path d="M3 7V5a2 2 0 0 1 2-2h5l3 3h6a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Zm0 3h18"/>',
    compare: '<path d="M4 7h16l-4-4M20 17H4l4 4"/>',
    upload: '<path d="M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5"/>',
    download: '<path d="M12 3v13m-5-5 5 5 5-5M4 16v5h16v-5"/>'
  };
  const svg = key => '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'+icons[key]+'</svg>';
  const entries = {
    verify: ['Photo verification', '/rwhs.html'],
    catalog: ['V6 photo browser', '/v6-photos.html'],
    edited: ['Edited Work', 'http://localhost:3006/'],
    planner: ['Sequence Planner', '/planner.html'],
    sequence: ['Sequence check', '/sequence-audit.html'],
    audit: ['Site duplicates', '/site-audit.html'],
    editor: ['Image editor', '/#editor'],
    library: ['Image library', '/#library'],
    history: ['Version history', '/#history'],
  };
  function link(key) {
    const [label,href] = entries[key];
    return `<a data-dest="${key}" href="${href}" aria-label="${label}" title="${label}">${svg(key)}<span>${label}</span></a>`;
  }
  const sidebar = document.createElement('aside');
  sidebar.id = 'studioSide';
  sidebar.innerHTML = `
    <div class="studioBrand"><span>${svg('logo')}</span><strong>Frame Studio</strong>
      <button id="closeNav" aria-label="Close navigation">${svg('close')}</button>
    </div>
    <nav aria-label="Workspace">
      <div class="studioGroup">Site operations</div>
      ${link('verify')}${link('catalog')}${link('edited')}${link('planner')}${link('sequence')}${link('audit')}
      <div class="studioGroup">Image tools</div>
      ${link('editor')}${link('library')}${link('history')}
      
    </nav>`;
  const drawer = document.createElement('dialog');
  drawer.id = 'mobileNav';
  drawer.setAttribute('aria-label','Workspace navigation');
  document.body.append(drawer);
  const bar = document.createElement('header');
  bar.className = 'studioBar';
  bar.innerHTML = `
    <button id="menuToggle">${svg('panel')}${svg('menu')}</button>
    <div class="studioPath"><span></span><b></b></div>`;
  shell.querySelector('.studioPage').prepend(bar);
  document.querySelectorAll('[data-symbol]').forEach(el=>el.insertAdjacentHTML('afterbegin',svg(el.dataset.symbol)));
  const toggle = bar.querySelector('#menuToggle');
  const mobile = matchMedia('(max-width: 960px)');
  let compact = false;
  try { compact = localStorage.getItem('studio.compact') === 'yes'; } catch {}
  function updateToggle() {
    const expanded = mobile.matches ? drawer.open : !compact;
    toggle.title = expanded ? 'Collapse navigation' : 'Open navigation';
    toggle.setAttribute('aria-label',toggle.title);
    toggle.setAttribute('aria-controls',mobile.matches ? drawer.id : sidebar.id);
    toggle.setAttribute('aria-expanded',String(expanded));
  }
  function layout() {
    drawer.close();
    (mobile.matches ? drawer : shell).prepend(sidebar);
    shell.classList.toggle('compact',compact && !mobile.matches);
    updateToggle();
  }
  mobile.addEventListener('change',layout);
  layout();
  toggle.onclick = () => {
    if (mobile.matches) {
      drawer.showModal();
      updateToggle();
    } else {
      compact = !compact;
      try { localStorage.setItem('studio.compact',compact?'yes':'no'); } catch {}
      layout();
    }
  };
  drawer.onclose = updateToggle;
  drawer.onclick = e => { if(e.target===drawer)drawer.close(); };
  sidebar.querySelector('#closeNav').onclick = () => drawer.close();
  function select(key) {
    for(const a of sidebar.querySelectorAll('a')) {
      if(a.dataset.dest===key)a.setAttribute('aria-current','page');
      else a.removeAttribute('aria-current');
    }
    bar.querySelector('.studioPath span').textContent = page==='editor'?'Image tools':'Site operations';
    bar.querySelector('.studioPath b').textContent = entries[key][0];
  }
  select(page);
  sidebar.addEventListener('click',e=>{
    const dest = e.target.closest('a')?.dataset.dest;
    if(!dest || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey)return;
    drawer.close();
    if(dest===page && page!=='editor') {
      e.preventDefault();
      window.scrollTo(0,0);
    }
    if(page==='editor' && ['history','editor','library'].includes(dest)) {
      e.preventDefault();
      if(dest==='history')showHistory(selected);
      else if(dest==='editor')location.hash='editor';
      else openDrawer(dest);
    }
  });
  return {select,close:()=>drawer.close()};
})();
