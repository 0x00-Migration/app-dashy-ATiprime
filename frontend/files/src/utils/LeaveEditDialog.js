/**
 * In-page replacement for `window.confirm()`.
 *
 * Dopame OS never shows native dialogs: `window.confirm()` answers `false`
 * straight away. Dashy asked that question in its router guard — "leave the
 * edit page and drop your changes?" — so on the platform the answer was always
 * "no": navigation away from an edit page was refused (or half-applied), and
 * the user was stuck in edit mode with unsaved changes.
 *
 * This dialog asks the same question with real, focusable buttons and resolves
 * a promise, so the guard can await it.
 */

const STYLE_ID = 'dashy-leave-edit-style'

const CSS = `
.dashy-leave-edit {
  position: fixed;
  inset: 0;
  z-index: 9999;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 1rem;
  background: rgba(0, 0, 0, 0.55);
  backdrop-filter: blur(2px);
}
.dashy-leave-edit-card {
  box-sizing: border-box;
  width: min(28rem, 100%);
  padding: 1.25rem 1.35rem 1.1rem;
  border-radius: 0.75rem;
  border: 1px solid var(--outline-color, #4a4558);
  background: var(--background, #1f1d26);
  color: var(--primary, #edeaf5);
  box-shadow: 0 1.5rem 3rem rgba(0, 0, 0, 0.45);
  font: 15px/1.55 system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
}
.dashy-leave-edit-card h2 {
  margin: 0 0 0.4rem;
  font-size: 1.05rem;
  font-weight: 600;
  color: var(--primary, #edeaf5);
}
.dashy-leave-edit-card p {
  margin: 0 0 1.1rem;
  color: var(--primary, #edeaf5);
  opacity: 0.85;
}
.dashy-leave-edit-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  justify-content: flex-end;
}
.dashy-leave-edit-actions button {
  font: inherit;
  padding: 0.45rem 0.9rem;
  border-radius: 0.5rem;
  cursor: pointer;
  border: 1px solid var(--outline-color, #6b6480);
  background: transparent;
  color: var(--primary, #edeaf5);
}
.dashy-leave-edit-actions button:hover {
  border-color: var(--primary, #edeaf5);
}
.dashy-leave-edit-actions button:focus-visible {
  outline: 2px solid var(--primary, #edeaf5);
  outline-offset: 2px;
}
.dashy-leave-edit-actions button.primary {
  border-color: var(--primary, #edeaf5);
  background: var(--primary, #edeaf5);
  color: var(--background, #1f1d26);
  font-weight: 600;
}
`

let isOpen = false

function injectStyle() {
  if (document.getElementById(STYLE_ID)) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = CSS
  document.head.appendChild(style)
}

/**
 * @param {string} message question to ask
 * @param {{ title?: string, stayLabel?: string, leaveLabel?: string }} [copy]
 * @returns {Promise<boolean>} true when the user agrees to leave and drop changes
 */
export function askLeaveEdit(message, copy = {}) {
  // One dialog at a time: a second navigation attempt while it is open is ignored.
  if (isOpen) return Promise.resolve(false)
  isOpen = true
  injectStyle()

  const {
    title = '还没保存的改动',
    stayLabel = '留下继续编辑',
    leaveLabel = '丢弃改动并离开',
  } = copy

  return new Promise((resolve) => {
    const previouslyFocused = document.activeElement
    const overlay = document.createElement('div')
    overlay.className = 'dashy-leave-edit'
    overlay.setAttribute('role', 'dialog')
    overlay.setAttribute('aria-modal', 'true')
    overlay.setAttribute('aria-labelledby', 'dashy-leave-edit-title')
    overlay.setAttribute('aria-describedby', 'dashy-leave-edit-body')

    const card = document.createElement('div')
    card.className = 'dashy-leave-edit-card'

    const heading = document.createElement('h2')
    heading.id = 'dashy-leave-edit-title'
    heading.textContent = title

    const body = document.createElement('p')
    body.id = 'dashy-leave-edit-body'
    body.textContent = message || '离开编辑页会丢弃尚未保存的改动。'

    const actions = document.createElement('div')
    actions.className = 'dashy-leave-edit-actions'

    const stay = document.createElement('button')
    stay.type = 'button'
    stay.className = 'primary'
    stay.textContent = stayLabel

    const leave = document.createElement('button')
    leave.type = 'button'
    leave.textContent = leaveLabel

    actions.append(stay, leave)
    card.append(heading, body, actions)
    overlay.append(card)

    const close = (answer) => {
      if (!isOpen) return
      isOpen = false
      document.removeEventListener('keydown', onKeyDown, true)
      overlay.remove()
      if (previouslyFocused instanceof HTMLElement) previouslyFocused.focus()
      resolve(answer)
    }

    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        close(false)
        return
      }
      if (event.key === 'Tab') {
        const order = [stay, leave]
        const index = order.indexOf(document.activeElement)
        const next = event.shiftKey ? index - 1 : index + 1
        event.preventDefault()
        order[(next + order.length) % order.length].focus()
      }
    }

    stay.addEventListener('click', () => close(false))
    leave.addEventListener('click', () => close(true))
    overlay.addEventListener('mousedown', (event) => {
      if (event.target === overlay) close(false)
    })
    document.addEventListener('keydown', onKeyDown, true)

    document.body.appendChild(overlay)
    stay.focus()
  })
}
