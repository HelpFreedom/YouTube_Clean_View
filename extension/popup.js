'use strict';

const byId = id => document.getElementById(id);
const flags = ['enabled', 'pending', 'reveal', 'stopMotion'];
const hints = {
  blur: 'Размывается только изображение. Название остаётся.',
  replace: 'Вместо картинки будет однотонная плашка.',
  hide: 'Карточка целиком исчезает из ленты.'
};
let options;
let tabId;
let writing = false;
let dirty = false;

function render() {
  for (const key of flags) byId(key).checked = options[key];
  byId('controls').disabled = !options.enabled;
  byId('state').textContent = options.enabled ? 'Фильтр включён' : 'Фильтр выключен';
  byId('sensitivity').value = options.sensitivity;
  byId('percent').value = options.sensitivity + '%';
  byId('hint').textContent = hints[options.mode];
  byId('reveal').disabled = options.mode === 'hide';
  document.querySelector('input[value="' + options.mode + '"]').checked = true;
}

async function updateStats() {
  if (!tabId || !options) return;
  const stats = await chrome.tabs.sendMessage(tabId, { type: 'stats' }).catch(() => null);
  const el = byId('status');
  el.classList.toggle('warn', Boolean(stats?.errors));
  if (!options.enabled) el.textContent = 'Все превью открыты';
  else if (!stats) el.textContent = 'Открой YouTube или обнови вкладку с лентой';
  else {
    const lines = ['Скрыто ' + stats.hidden + ' из ' + stats.done];
    if (stats.pending) lines.push('В очереди ' + stats.pending);
    if (stats.errors) lines.push('Без оценки ' + stats.errors);
    el.textContent = lines.join('  ·  ');
  }
}

// Serialize writes, coalescing intermediate slider positions on a busy browser.
async function save() {
  dirty = true;
  if (writing) return;
  writing = true;
  try {
    while (dirty) {
      dirty = false;
      await chrome.storage.local.set({ options });
    }
    updateStats();
  } catch {
    byId('state').textContent = 'Ошибка сохранения настроек';
  } finally {
    writing = false;
  }
}

async function init() {
  const [data, tabs] = await Promise.all([
    chrome.storage.local.get('options'),
    chrome.tabs.query({ active: true, currentWindow: true })
  ]);
  tabId = tabs[0]?.id;
  options = CleanView.settings(data.options);
  render();
  document.addEventListener('input', ({ target }) => {
    if (target.name === 'mode') options.mode = target.value;
    else if (target.id === 'sensitivity') options.sensitivity = target.valueAsNumber;
    else if (flags.includes(target.id)) options[target.id] = target.checked;
    else return;
    render();
    save();
  });
  byId('reset').onclick = () => {
    options = { ...CleanView.defaults };
    render();
    save();
  };
  updateStats();
  setInterval(updateStats, 600);
}
init();
