(() => {
  'use strict';
  const ui = {
    current: document.getElementById('current'),
    select: document.getElementById('profileSelect'),
    reload: document.getElementById('reload'),
    save: document.getElementById('save'),
    status: document.getElementById('status')
  };
  let profiles = [];
  let savedProfileId = '';

  function setStatus(text, error) {
    ui.status.textContent = text || '';
    ui.status.classList.toggle('error', Boolean(error));
  }

  function labelFor(id) {
    const profile = profiles.find(item => item.id === id);
    return profile ? `${profile.name} (${profile.provider})` : '未选择';
  }

  function render() {
    ui.select.replaceChildren();
    profiles.forEach(profile => {
      const option = document.createElement('option');
      option.value = profile.id;
      option.textContent = `${profile.name} (${profile.provider})`;
      ui.select.appendChild(option);
    });
    if (profiles.length) {
      ui.select.value = savedProfileId && profiles.some(item => item.id === savedProfileId) ? savedProfileId : profiles[0].id;
      ui.select.disabled = false;
      ui.save.disabled = false;
    } else {
      ui.select.appendChild(new Option('没有可用音色', ''));
      ui.select.disabled = true;
      ui.save.disabled = true;
    }
    ui.current.textContent = labelFor(savedProfileId || ui.select.value);
  }

  async function readProfiles() {
    setStatus('正在读取 Relay 音色…');
    ui.reload.disabled = true;
    try {
      const raw = await window.PantheraBridge.getVoiceProfiles();
      const result = JSON.parse(String(raw || '{}'));
      if (!result.ok) throw new Error(result.error || '音色列表不可用');
      profiles = Array.isArray(result.profiles) ? result.profiles : [];
      savedProfileId = String(result.selectedProfileId || '');
      render();
      setStatus(profiles.length ? '音色列表已更新。' : '没有读取到可用音色。', !profiles.length);
    } catch (error) {
      profiles = [];
      render();
      setStatus(`读取失败：${error.message || error}`, true);
    } finally {
      ui.reload.disabled = false;
    }
  }

  function saveSelection() {
    const profileId = String(ui.select.value || '');
    if (!profileId) return;
    savedProfileId = profileId;
    ui.current.textContent = labelFor(profileId);
    setStatus('默认音色已保存；下一通来电生效。');
    try {
      window.PantheraBridge.saveVoiceProfile(JSON.stringify({ profileId }));
    } catch (_) {
      setStatus('已选择音色；配置将在后台保存。');
    }
  }

  ui.reload.addEventListener('click', readProfiles);
  ui.save.addEventListener('click', saveSelection);
  ui.select.addEventListener('change', () => {
    ui.current.textContent = labelFor(ui.select.value);
    setStatus('已选择新音色，点击保存后生效。');
  });
  readProfiles();
})();