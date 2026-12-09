// Adapted from Magic UI's MIT-licensed Magic Card, listed on 21st.dev.
// https://21st.dev/community/components/magicui/magic-card
export default function MagicCard({ as: Component = 'div', className = '', children, ...props }) {
  function move(event) {
    if (event.pointerType !== 'mouse') return
    const card = event.currentTarget
    const bounds = card.getBoundingClientRect()
    card.style.setProperty('--studio-magic-x', `${event.clientX - bounds.left}px`)
    card.style.setProperty('--studio-magic-y', `${event.clientY - bounds.top}px`)
  }
  return <Component {...props} className={`studio-magic-card ${className}`} onPointerMove={move}>{children}</Component>
}
