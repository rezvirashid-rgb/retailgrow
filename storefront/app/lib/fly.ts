/** The chosen item travels from where it was shown to the bag. It is decoration, so it never delays anything. */
export function fly(src: string, from: Element | null) {
  const bag = document.querySelector('[data-bag]');
  if (!from || !bag || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const a = from.getBoundingClientRect(), b = bag.getBoundingClientRect(), size = Math.min(160, a.width), img = new Image();
  img.src = src; img.alt = ''; img.dataset.flying = '';
  Object.assign(img.style, { position: 'fixed', left: `${a.left + a.width / 2 - size / 2}px`, top: `${Math.max(0, a.top + a.height / 2 - size / 2)}px`, width: `${size}px`, height: `${size}px`, objectFit: 'cover', borderRadius: '50%', zIndex: '60', pointerEvents: 'none', boxShadow: '0 12px 30px rgb(0 0 0 / .2)' });
  document.body.append(img);
  // When the header has scrolled away, aim for the top of the screen where it would be.
  const x = b.left + b.width / 2 - parseFloat(img.style.left) - size / 2, y = Math.max(24, b.top + b.height / 2) - parseFloat(img.style.top) - size / 2;
  img.animate([{ transform: 'none', opacity: 1 }, { transform: `translate(${x * 0.5}px, ${Math.min(y, 0) - 60}px) scale(.6)`, opacity: 1, offset: 0.45 }, { transform: `translate(${x}px, ${y}px) scale(.12)`, opacity: 0.4 }], { duration: 750, easing: 'cubic-bezier(.3,.1,.3,1)' }).finished.finally(() => img.remove());
}
