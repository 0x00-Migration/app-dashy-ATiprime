/*
 * Readable names for Dashy's icon-only controls.
 *
 * Upstream renders the edit / open / menu / widget actions as bare <svg> or
 * <button> elements whose only name lives in a hover tooltip, so a screen
 * reader (and the Dopame OS agent, which reads the same tree) sees
 * "clickable" with no label. This script decorates them at runtime instead of
 * patching every Vue component, so the upstream bundle stays untouched.
 *
 * It also turns every section into a landmark ("region", named by its heading)
 * and adds a text label to each tile's status dot, so "is it online?" is
 * answerable from the tree and not only from a colour.
 */
(function () {
  'use strict'

  if (window.__dashyA11yLoaded) return
  window.__dashyA11yLoaded = true

  var documentLang = 'zh-CN'
  if (document.documentElement.lang !== documentLang) document.documentElement.lang = documentLang

  var CONFIG_ICON_LABELS = ['打开配置编辑器', '进入编辑模式', '导航链接', '切换视图', '账户']
  var STATUS_TEXT = { green: '在线', red: '离线', yellow: '检查中', grey: '无响应' }
  var SECTION_ACTION_SUFFIX = ['打开分组链接', '编辑分组', '分组更多操作']

  function text(node) {
    return (node && node.textContent ? node.textContent : '').replace(/\s+/g, ' ').trim()
  }

  function isNamed(element) {
    if (element.getAttribute('aria-label')) return true
    if (element.getAttribute('aria-labelledby')) return true
    if (text(element)) return true
    if (element.tagName === 'IMG' && element.getAttribute('alt')) return true
    return false
  }

  function makeButtonLike(element, label) {
    element.setAttribute('role', 'button')
    element.setAttribute('tabindex', '0')
    element.setAttribute('aria-label', label)
    if (element.dataset.a11yKey === '1') return
    element.dataset.a11yKey = '1'
    element.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      }
    })
  }

  /* Every section becomes a region named by its own heading. */
  function nameSections() {
    var sections = document.querySelectorAll('div.collapsable')
    for (var index = 0; index < sections.length; index += 1) {
      var section = sections[index]
      var heading = section.querySelector('.section-header h3')
      if (!heading) continue
      var title = text(heading) || ('分组 ' + (index + 1))
      if (!heading.id) heading.id = 'dashy-section-title-' + index
      section.setAttribute('role', 'region')
      section.setAttribute('aria-labelledby', heading.id)

      var header = section.querySelector('.section-header')
      if (!header || header.dataset.a11yKey === '1') continue
      header.dataset.a11yKey = '1'

      var sectionIcon = header.querySelector('svg.section-icon')
      if (sectionIcon) makeButtonLike(sectionIcon, '折叠或展开“' + title + '”')

      var actions = header.querySelectorAll('svg.header-action')
      for (var actionIndex = 0; actionIndex < actions.length; actionIndex += 1) {
        var suffix = SECTION_ACTION_SUFFIX[actionIndex] || '分组操作'
        makeButtonLike(actions[actionIndex], suffix + '“' + title + '”')
      }
    }
  }

  /* The top-right settings icons are SVGs with a tooltip and nothing else. */
  function nameConfigIcons() {
    var icons = document.querySelectorAll('.config-buttons > svg')
    for (var index = 0; index < icons.length; index += 1) {
      var icon = icons[index]
      if (icon.dataset.a11yKey === '1') continue
      var label = CONFIG_ICON_LABELS[index] || '设置操作'
      if (icon.classList.contains('disabled')) label += '（当前不可用）'
      makeButtonLike(icon, label)
    }
  }

  /* Widget controls: refresh / edit / remove, all icon buttons. */
  var WIDGET_LABELS = ['编辑小组件', '删除小组件', '刷新小组件']
  function nameWidgetButtons() {
    var buttons = document.querySelectorAll('.widget button, .widget-list button')
    for (var index = 0; index < buttons.length; index += 1) {
      var button = buttons[index]
      if (button.dataset.a11yKey === '1' || isNamed(button)) continue
      var widget = button.closest('.widget')
      var widgetName = widget ? text(widget.querySelector('.widget-title, .title, h3')) : ''
      var label = WIDGET_LABELS[WIDGET_LABELS.length - 1]
      var classes = button.className || ''
      if (classes.indexOf('edit') > -1) label = WIDGET_LABELS[0]
      else if (classes.indexOf('remove') > -1) label = WIDGET_LABELS[1]
      button.dataset.a11yKey = '1'
      button.setAttribute('aria-label', widgetName ? label + '“' + widgetName + '”' : label)
    }
  }

  /* "Is this tile up?" has to be readable, not just a colour. */
  function nameStatusDots() {
    var dots = document.querySelectorAll('.item .indicator .dot')
    for (var index = 0; index < dots.length; index += 1) {
      var dot = dots[index]
      var colour = 'grey'
      var match = /dot-(green|red|yellow|grey)/.exec(dot.className || '')
      if (match) colour = match[1]
      var indicator = dot.closest('.indicator')
      if (!indicator) continue
      var label = '服务状态：' + (STATUS_TEXT[colour] || '未知')
      if (indicator.getAttribute('aria-label') !== label) {
        indicator.setAttribute('role', 'img')
        indicator.setAttribute('aria-label', label)
      }
    }
  }

  /* Modal form fields render as a caption + bare <input>: give each a name. */
  function nameFormFields() {
    var fields = document.querySelectorAll('input:not([type=hidden]):not([type=checkbox]):not([type=radio]), textarea, select')
    for (var index = 0; index < fields.length; index += 1) {
      var field = fields[index]
      if (field.dataset.a11yKey === '1') continue
      if (field.getAttribute('aria-label') || field.getAttribute('aria-labelledby')) {
        field.dataset.a11yKey = '1'
        continue
      }
      if (field.labels && field.labels.length) {
        field.dataset.a11yKey = '1'
        continue
      }
      var name = ''
      var previous = field.previousElementSibling
      var hops = 0
      while (previous && hops < 4 && !name) {
        var candidate = text(previous)
        if (candidate && candidate.length <= 60 && previous.tagName !== 'INPUT') name = candidate
        previous = previous.previousElementSibling
        hops += 1
      }
      if (!name && field.getAttribute('placeholder')) name = field.getAttribute('placeholder')
      if (!name && field.parentElement) {
        var parentText = text(field.parentElement).slice(0, 60)
        if (parentText) name = parentText
      }
      if (!name) continue
      field.dataset.a11yKey = '1'
      field.setAttribute('aria-label', name)
    }
  }

  /* Nearest caption text before an element, walking up a couple of levels:
   * the caption and its control are siblings, but sometimes cousins. */
  function nearbyCaption(element) {
    var node = element
    for (var level = 0; level < 3 && node; level += 1) {
      var sibling = node.previousElementSibling
      while (sibling) {
        var candidate = text(sibling)
        if (candidate && candidate.length <= 20) return candidate
        sibling = sibling.previousElementSibling
      }
      node = node.parentElement
    }
    return ''
  }

  /* Dashy's quick-pickers are vue-select comboboxes named only by a caption
   * above them ("主题", "布局", "项目尺寸"), while vue-select ships the
   * placeholder "Search for option" as their aria-label. */
  var COMBO_PLACEHOLDER_LABELS = ['Search for option', 'Select option', 'Select an option']
  function nameComboboxes() {
    var boxes = document.querySelectorAll('[role="combobox"]')
    for (var index = 0; index < boxes.length; index += 1) {
      var box = boxes[index]
      if (box.dataset.a11yKey === '1') continue
      var current = box.getAttribute('aria-label')
      if (current && COMBO_PLACEHOLDER_LABELS.indexOf(current) === -1) continue
      var name = nearbyCaption(box)
      if (!name) continue
      // Drop a labelledby that points at nothing, or it would win over the label.
      var labelledby = box.getAttribute('aria-labelledby')
      if (labelledby) {
        var hasTarget = labelledby.split(' ').some(function (id) {
          var node = document.getElementById(id)
          return node && text(node)
        })
        if (!hasTarget) box.removeAttribute('aria-labelledby')
      }
      box.dataset.a11yKey = '1'
      box.setAttribute('aria-label', name + '选择')
    }
  }

  function decorate() {
    try {
      nameSections()
      nameConfigIcons()
      nameWidgetButtons()
      nameStatusDots()
      nameComboboxes()
      nameFormFields()
    } catch (error) {
      /* A half-decorated page is still usable; never break the dashboard. */
      if (window.console && console.warn) console.warn('[a11y] decoration skipped', error)
    }
  }

  var pending = false
  function schedule() {
    if (pending) return
    pending = true
    requestAnimationFrame(function () {
      pending = false
      decorate()
    })
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', schedule)
  } else {
    schedule()
  }

  var observer = new MutationObserver(schedule)
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['class'],
  })
})()
