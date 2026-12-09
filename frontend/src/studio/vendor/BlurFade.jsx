// Adapted from Magic UI's MIT-licensed Blur Fade, listed on 21st.dev.
// https://21st.dev/community/components/magicui/blur-fade
// CSS handles the enter transition and reduced-motion preferences in Studio.
export default function BlurFade({ children, className = '', delay = 0, ...props }) {
  return (
    <div {...props} className={`studio-blur-fade ${className}`} style={{ '--studio-enter-delay': `${delay}ms` }}>
      {children}
    </div>
  )
}
