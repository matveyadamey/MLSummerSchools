const paths = {
  grid:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  calendar:'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2M7 3v4m10-4v4M3 10h18M8 15h.1m4 0h.1m4 0h.1',
  clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2',
  bookmark:'M6 4q0-1 1-1h10q1 0 1 1v17l-6-4-6 4z',
  telegram:'M21 3 2 11l7 3 9-8-7 9 6 5q1 1 1.5-.5L22 4q.2-1.5-1-1Z',
  palette:'M12 3a9 9 0 1 0 0 18c4 0-1-5 3-5h2c7 0 5-13-5-13ZM7 13h.2M9 8h.2m4.7-1h.2M17 11h.2',
  plus:'M12 5v14M5 12h14', x:'M6 6l12 12M6 18 18 6',
  magnifier:'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM16 16l5 5',
  down:'M6 9l6 6 6-6', right:'M9 6l6 6-6 6', left:'M15 6l-6 6 6 6',
  education:'M2 9l10-5 10 5-10 5zM6 11v6q6 5 12 0v-6m4-2v7',
  pin:'M19 10c0 5-7 12-7 12S5 15 5 10a7 7 0 1 1 14 0ZM14 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  topic:'M3 4v7l10 10 8-8L11 3H4Z M8 8h.5',
  funds:'M20 8H5a2 2 0 0 1 0-4h13v4M3 6v12q0 2 2 2h15V8m0 4h-5v4h5',
  mode:'M5 4h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM12 17v3m-4 0h8',
  sort:'M8 5h13M8 10h9M8 15h5M3 4v16l-2-3m2 3 3-3',
  link:'M10 14l4-4M7 11l-2 2a4 4 0 0 0 6 6l2-2M11 7l2-2a4 4 0 0 1 6 6l-2 2',
  external:'M6 18 18 6M7 6h11v11', sync:'M17 2l4 4-4 4M3 12a9 9 0 0 1 15.5-6.3L21 6M7 22l-4-4 4-4M21 12a9 9 0 0 1-15.5 6.3L3 18', check:'M4 13l5 5L20 6',
};

export function icon(name) {
  return `<svg class="icon ${name}" viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
}

// A wire surface, an engraved globe or a tilted family of concentric rings.
function illustration(design) {
  const lines = [];
  if (design === 'academic') {
    for (let i = 1; i <= 8; i++) {
      lines.push(`<ellipse rx="${i * 13}" ry="104"/><ellipse cy="${(i - 4.5) * 25}" rx="${Math.sqrt(104 ** 2 - ((i - 4.5) * 25) ** 2)}" ry="12"/>`);
    }
    lines.push('<ellipse rx="178" ry="36"/><circle cx="164" cy="14" r="4" fill="currentColor"/>');
  } else if (design === 'linear') {
    for (let i = 0; i < 32; i++) {
      lines.push(`<ellipse rx="${165 - i * 2.4}" ry="${94 - i * 1.95}" transform="rotate(${i * 2.7})"/>`);
    }
  } else {
    for (let i = 0; i < 32; i++) {
      const a = i / 31;
      lines.push(`<path d="M0 ${137 - a * 95} C150 ${-38 + a * 260} 175 ${238 - a * 260} 325 ${88 - a * 53} S470 ${62 + a * 190} 610 ${52 - a * 90}"/>`);
    }
    for (const [x, y, r] of [[169,122,3],[259,37,4],[325,88,4],[426,22,3],[468,148,5],[92,47,2]]) {
      lines.push(`<circle cx="${x}" cy="${y}" r="${r}" fill="currentColor"/>`);
    }
  }
  const transform = design === 'modern' ? '' : 'translate(359 99) rotate(-17)';
  return `<svg viewBox="0 0 550 190" fill="none" stroke="currentColor" stroke-width=".95"><g transform="${transform}">${lines.join('')}</g></svg>`;
}

function positionMenu() {
  const menu = document.querySelector(':popover-open');
  if (!menu) return;
  const rect = document.querySelector(`[popovertarget="${menu.id}"]`).getBoundingClientRect();
  if (rect.bottom < 0 || rect.top > innerHeight) return menu.hidePopover();
  const below = innerHeight - rect.bottom;
  const above = rect.top > below && below < Math.min(390, menu.scrollHeight) + 20;
  menu.style.top = above ? 'auto' : `${rect.bottom + 7}px`;
  menu.style.bottom = above ? `${innerHeight - rect.top + 7}px` : 'auto';
  menu.style.maxHeight = `${Math.min(390, (above ? rect.top : below) - 18)}px`;
  menu.style.left = `${Math.max(10, Math.min(rect.left, document.documentElement.clientWidth - menu.offsetWidth - 10))}px`;
}

export function setupAppearance() {
  document.querySelectorAll('[data-icon]').forEach(el => { el.outerHTML = icon(el.dataset.icon); });
  const menu = document.querySelector('#themes');
  document.addEventListener('toggle', e => {
    if (e.target.matches(':popover-open')) positionMenu();
  }, true);
  window.addEventListener('scroll', positionMenu, { passive: true });
  window.addEventListener('resize', positionMenu);
  const system = matchMedia('(prefers-color-scheme: dark)');
  const params = new URLSearchParams(location.search);
  function choose(key, value) {
    const buttons = [...menu.querySelectorAll(`[data-${key}]`)];
    const selected = buttons.find(button => button.dataset[key] === value) || buttons[0];
    for (const button of buttons) button.setAttribute('aria-pressed', button === selected);
    const root = document.documentElement.dataset;
    if (key === 'design') {
      root.design = selected.dataset.design;
      document.querySelector('.illustration').innerHTML = illustration(root.design);
    } else {
      root.color = selected.dataset.color === 'auto' ? (system.matches ? 'dark' : 'light') : selected.dataset.color;
    }
  }
  for (const key of ['design', 'color']) {
    choose(key, params.get(key) || localStorage.getItem('ml.' + key));
    menu.querySelectorAll(`[data-${key}]`).forEach(button => button.addEventListener('click', () => {
      choose(key, button.dataset[key]);
      localStorage.setItem('ml.' + key, button.dataset[key]);
      if (params.has(key)) {
        params.set(key, button.dataset[key]);
        history.replaceState(history.state, '', `?${params}${location.hash}`);
      }
    }));
  }
  system.addEventListener('change', () => {
    if (menu.querySelector('[data-color="auto"][aria-pressed="true"]')) choose('color', 'auto');
  });
}
