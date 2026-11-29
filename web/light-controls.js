import { canCommand, supportsBrightness, supportsRgb } from './model.js';

export class LightDrafts {
  constructor() { this.generation = -1; this.values = new Map(); }
  sync(generation, lights, selectedIds) {
    if (this.generation !== generation) { this.values.clear(); this.generation = generation; }
    var retained = new Set(lights.filter(function (l) { return selectedIds.indexOf(l.id) >= 0; }).map(function (l) { return l.id; }));
    this.values.forEach(function (_, id) { if (!retained.has(id)) this.values.delete(id); }, this);
  }
  get(light) {
    if (!this.values.has(light.id)) this.values.set(light.id, {
      open: false, brightness: light.brightness === null ? 100 : Math.round(light.brightness * 100 / 255), color: '#ffffff'
    });
    return this.values.get(light.id);
  }
}

export function renderLightControls(light, draft, context) {
  var { create: el, button, t, state, now, command } = context;
  if (!supportsBrightness(light) && !supportsRgb(light)) return null;
  var disabled = !canCommand(state, light, now);
  var section = el('div', 'light-controls');
  var panel = el('fieldset', 'light-drafts'); panel.id = 'draft-' + light.id; panel.disabled = disabled;
  panel.hidden = !draft.open;
  panel.appendChild(el('legend', '', t('draftControls')));
  var more = button(t('moreControls'), function () {
    draft.open = !draft.open; panel.hidden = !draft.open; more.setAttribute('aria-expanded', String(draft.open));
  }, 'quiet', disabled);
  more.setAttribute('aria-expanded', String(draft.open)); more.setAttribute('aria-controls', panel.id);
  more.setAttribute('aria-label', light.name + ': ' + t('moreControls'));
  section.appendChild(more); section.appendChild(panel);
  if (supportsBrightness(light)) {
    var brightnessLabel = el('label', 'draft-label');
    var value = el('span', '', t('brightnessDraft') + ': ' + draft.brightness + '%');
    var slider = el('input'); slider.type = 'range'; slider.min = '0'; slider.max = '100'; slider.step = '1';
    slider.id = 'brightness-' + light.id; slider.value = String(draft.brightness); slider.disabled = disabled;
    var applyBrightness = button(t('applyBrightness'), function () {
      if (Number.isInteger(draft.brightness) && draft.brightness > 0 && draft.brightness <= 100)
        command(light.id, { on: true, brightness: Math.max(1, Math.round(draft.brightness * 255 / 100)) });
    }, 'button', disabled || draft.brightness === 0);
    slider.addEventListener('input', function () {
      draft.brightness = Number(slider.value); value.textContent = t('brightnessDraft') + ': ' + draft.brightness + '%';
      applyBrightness.disabled = disabled || draft.brightness <= 0;
    });
    brightnessLabel.appendChild(value); brightnessLabel.appendChild(slider); panel.appendChild(brightnessLabel); panel.appendChild(applyBrightness);
  }
  if (supportsRgb(light)) {
    var colorLabel = el('label', 'draft-label', t('colorDraft'));
    var color = el('input'); color.type = 'color'; color.id = 'color-' + light.id; color.value = draft.color; color.disabled = disabled;
    color.addEventListener('input', function () { draft.color = color.value; });
    colorLabel.appendChild(color); panel.appendChild(colorLabel);
    panel.appendChild(button(t('applyColor'), function () {
      if (!/^#[0-9a-f]{6}$/i.test(draft.color)) return;
      command(light.id, { on: true, rgb: [1, 3, 5].map(function (offset) { return parseInt(draft.color.slice(offset, offset + 2), 16); }) });
    }, 'button', disabled));
  }
  return section;
}
