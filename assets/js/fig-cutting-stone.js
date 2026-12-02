// Cutting Stone: count along. Each press adds one to a 64-bit number and the
// 64 cells show it in binary (lowest bit at the right). As in the installation,
// a second strike within 50 ms is ignored.
(() => {
  const root = document.querySelector('[data-bits]');
  if (!root) return;
  const cells = [...root.querySelectorAll('.bits-row i')];   // left to right: bit 63 ... bit 0
  const button = root.querySelector('[data-strike]');
  const out = root.querySelector('[data-o="count"]');
  const COOLDOWN_MS = 50;
  let count = 0n;
  let last = -Infinity;

  function render() {
    for (let bit = 0; bit < 64; bit++) {
      cells[63 - bit].classList.toggle('is-1', ((count >> BigInt(bit)) & 1n) === 1n);
    }
    out.textContent = count.toLocaleString('en-US');
  }

  button.addEventListener('click', () => {
    const now = performance.now();
    if (now - last < COOLDOWN_MS) return;
    last = now;
    count = (count + 1n) & 0xffffffffffffffffn;
    button.classList.add('is-hit');
    setTimeout(() => button.classList.remove('is-hit'), 90);
    render();
  });
  render();
})();
