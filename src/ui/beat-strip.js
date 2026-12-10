// 顶部实时小节节拍灯：4 盏拍灯 + 小节计数 + BPM。
// 每帧只改 transform/opacity（合成器属性），不触发布局，保证随屏幕刷新稳步跳动。

export function createBeatStrip(container, { beatsPerBar = 4, bpm = 96 } = {}) {
  container.classList.add('beat-strip');
  container.innerHTML = '';

  const label = document.createElement('div');
  label.className = 'beat-label';
  label.innerHTML = `<span class="beat-title">小节节拍</span><span class="beat-bpm">${bpm} BPM</span>`;
  container.appendChild(label);

  const lamps = [];
  const row = document.createElement('div');
  row.className = 'beat-lamps';
  for (let i = 0; i < beatsPerBar; i++) {
    const lamp = document.createElement('div');
    lamp.className = 'beat-lamp' + (i === 0 ? ' is-downbeat' : '');
    lamp.innerHTML = `<span class="lamp-core"></span><span class="lamp-num">${i + 1}</span>`;
    row.appendChild(lamp);
    lamps.push(lamp);
  }
  container.appendChild(row);

  const barTag = document.createElement('div');
  barTag.className = 'beat-bar';
  barTag.textContent = '第 1 小节';
  container.appendChild(barTag);

  let lastBar = -1;
  return {
    update({ beat, pulse, bar }) {
      lamps.forEach((lamp, i) => {
        if (i === beat) {
          const scale = 1 + 0.22 * pulse;
          lamp.style.transform = `scale(${scale.toFixed(3)})`;
          lamp.style.setProperty('--pulse', pulse.toFixed(3));
          lamp.classList.add('is-active');
        } else {
          lamp.style.transform = 'scale(1)';
          lamp.style.setProperty('--pulse', '0');
          lamp.classList.remove('is-active');
        }
      });
      if (bar !== lastBar) {
        lastBar = bar;
        barTag.textContent = `第 ${bar + 1} 小节`;
      }
    },
    setBpm(v) {
      label.querySelector('.beat-bpm').textContent = `${v} BPM`;
    },
  };
}
