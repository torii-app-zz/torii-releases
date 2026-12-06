(function () {
  'use strict'
  var NS = 'urn:x-cast:app.torii'
  var context = cast.framework.CastReceiverContext.getInstance()
  var player = context.getPlayerManager()
  var events = cast.framework.events
  var idle = document.getElementById('idle')
  var note = document.getElementById('note')
  var subsBox = document.getElementById('subs')

  // What the app says of this video (it comes in the load): where in the episode the
  // run begins, and the subtitles to draw.
  var cfg = { start: 0, subs: [], active: -1, debug: false }
  var cues = []
  var complete = false
  var pollTimer = null
  var noteTimer = null
  var holdUntil = 0

  function say(text, ms) {
    clearTimeout(noteTimer)
    if (!text) { note.className = ''; return }
    note.textContent = text
    note.className = 'on'
    if (ms) noteTimer = setTimeout(function () { note.className = '' }, ms)
  }

  window.addEventListener('error', function (e) { say('Receptor: ' + e.message, 8000) })

  // ---- the subtitles
  function activeSub() {
    for (var i = 0; i < cfg.subs.length; i++) if (cfg.subs[i].id === cfg.active) return cfg.subs[i]
    return null
  }
  function fetchCues() {
    clearTimeout(pollTimer)
    var sub = activeSub()
    if (!sub) { cues = []; return }
    var wanted = sub.id
    fetch(sub.url, { cache: 'no-store' })
      .then(function (r) { return r.text() })
      .then(function (body) {
        if (cfg.active !== wanted) return
        // A list that grows (JSON, from the phone as it makes the video) or a whole WebVTT file.
        var data = body.charAt(0) === '{' ? JSON.parse(body) : { cues: parseVtt(body), complete: true }
        cues = data.cues || []
        complete = !!data.complete
        if (!complete) pollTimer = setTimeout(fetchCues, 4000)
      })
      .catch(function () { pollTimer = setTimeout(fetchCues, 6000) })
  }
  function clock(s) {
    var p = s.trim().split(':').map(parseFloat)
    return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1]
  }
  function parseVtt(text) {
    var out = []
    var lines = text.split(/\r?\n/)
    for (var i = 0; i < lines.length; i++) {
      var m = lines[i].match(/^\s*([\d:.]+)\s*-->\s*([\d:.]+)/)
      if (!m) continue
      var body = []
      for (i = i + 1; i < lines.length && lines[i].trim() !== ''; i++) body.push(lines[i])
      out.push({ s: clock(m[1]), e: clock(m[2]), t: body.join('\n') })
    }
    return out
  }
  // The list is the whole episode, so the player's time is the episode's.
  function episodeTime() {
    return player.getCurrentTimeSec() || 0
  }
  // The cue's text as nodes, never as markup: italics and bold are the only tags kept, any other
  // whole tag goes, and the rest (a tag left open too) is text. Its entities are read here.
  var ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', lrm: '‎', rlm: '‏' }
  function decode(s) {
    return s.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, function (all, name) {
      if (name.charAt(0) !== '#') return ENTITIES[name.toLowerCase()] || all
      var code = name.charAt(1) === 'x' || name.charAt(1) === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10)
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all
    })
  }
  function cueNodes(s) {
    var root = document.createElement('span')
    root.className = 'line'
    var stack = [root]
    var re = /<(\/?)([a-z]*)[^<>]*>/gi
    var at = 0
    var m
    function text(t) { if (t) stack[stack.length - 1].appendChild(document.createTextNode(decode(t))) }
    while ((m = re.exec(s))) {
      text(s.slice(at, m.index))
      at = re.lastIndex
      var tag = m[2].toLowerCase()
      if (tag !== 'i' && tag !== 'b') continue
      if (!m[1]) {
        var el = document.createElement(tag)
        stack[stack.length - 1].appendChild(el)
        stack.push(el)
      } else if (stack.length > 1 && stack[stack.length - 1].tagName.toLowerCase() === tag) {
        stack.pop()
      }
    }
    text(s.slice(at))
    return root
  }
  // How the app asks the subtitles to look (size, delay, color, border, font); the default is ours.
  var look = { scale: 100, delay: 0, color: 'original', border: 'original', font: 'original' }
  var COLORS = { original: '#fff', white: '#fff', yellow: '#FFE45C', cyan: '#8FD8FF' }
  var FONTS = { original: 'system-ui, sans-serif', arial: 'Arial, "Liberation Sans", sans-serif', verdana: 'Verdana, "DejaVu Sans", sans-serif', trebuchet: '"Trebuchet MS", sans-serif' }
  function outline(r) {
    var d = r * 0.8
    return [[-r, 0], [r, 0], [0, -r], [0, r], [-d, -d], [d, -d], [-d, d], [d, d]].map(function (o) { return o[0] + 'vh ' + o[1] + 'vh #000' }).join(', ')
  }
  function applyLook() {
    subsBox.style.fontSize = (4.2 * look.scale / 100) + 'vh'
    subsBox.style.color = COLORS[look.color] || COLORS.original
    subsBox.style.fontFamily = FONTS[look.font] || FONTS.original
    var box = look.border === 'box'
    subsBox.style.textShadow = box ? 'none' : outline(look.border === 'thin' ? 0.12 : look.border === 'thick' ? 0.5 : 0.25)
    subsBox.className = box ? 'boxed' : ''
  }
  function render() {
    var t = episodeTime() - look.delay
    var out = []
    for (var i = 0; i < cues.length; i++) {
      var c = cues[i]
      if (c.s <= t && t < c.e) out.push(String(c.t))
    }
    if (cfg.debug) {
      var d = document.getElementById('dbg')
      d.style.display = 'block'
      var first = null
      for (var j = 0; j < cues.length; j++) if (cues[j].e > t) { first = cues[j]; break }
      d.textContent = 'tv=' + (player.getCurrentTimeSec() || 0).toFixed(2) + '  start=' + cfg.start.toFixed(2) + '  ep=' + t.toFixed(2) +
        '\nui=' + (customUi ? 'own' : 'google') + '  cast-media-player=' + document.getElementsByTagName('cast-media-player').length +
        '\ncues=' + cues.length + (first ? '  next ' + first.s.toFixed(2) + '-' + first.e.toFixed(2) : '') + '  state=' + player.getPlayerState()
    }
    var shown = out.join('\n')
    // Drawn again only when the words change (or something else cleared the box).
    if (shown === shownText && (!shown || subsBox.firstChild)) return
    shownText = shown
    subsBox.textContent = ''
    if (shown) subsBox.appendChild(cueNodes(shown))
  }
  var shownText = ''
  setInterval(render, 200)

  // ---- the load: take what the app sent
  player.setMessageInterceptor(cast.framework.messages.MessageType.LOAD, function (request) {
    var data = (request.media && request.media.customData) || {}
    title = (request.media && request.media.metadata && request.media.metadata.title) || ''
    osdUntil = Date.now() + 6000
    cfg = { start: data.start || 0, subs: data.subs || [], active: data.active === undefined ? -1 : data.active, debug: !!data.debug }
    cues = []
    complete = false
    subsBox.textContent = ''
    say('')
    holdUntil = Date.now() + 15000
    idle.className = 'off'
    fetchCues()
    return request
  })

  // ---- what is on screen
  function update() {
    try {
      var state = player.getPlayerState()
      // The mark shows only while nothing plays: not for a while after a load asked for something
      // (the player may still say idle for a moment), and never while there is a picture.
      var on = state === cast.framework.messages.PlayerState.IDLE && Date.now() > holdUntil
      idle.className = on ? '' : 'off'
      if (on) { subsBox.textContent = ''; cues = [] }
      if (state === cast.framework.messages.PlayerState.PLAYING) say('')
    } catch (e) {}
  }

  // ---- the receiver starts: the channel with the app is declared first, and a step that
  // fails must not keep the receiver from telling the phone it is ready.
  // Our own picture and bar, over a plain video element. If this player does not take it, Google's own is used.
  var video = document.getElementById('v')
  var customUi = false
  try {
    if (typeof player.setMediaElement === 'function') {
      player.setMediaElement(video)
      customUi = true
    }
  } catch (e) {}
  if (!customUi) {
    video.remove()
    document.body.insertBefore(document.createElement('cast-media-player'), document.body.firstChild)
  }
  var osd = document.getElementById('osd')
  var waitRing = document.getElementById('wait')
  var title = ''
  var osdUntil = 0
  function mmss(s) {
    s = Math.max(0, Math.floor(s || 0))
    var h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60
    return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (x < 10 ? '0' : '') + x
  }
  function paintOsd() {
    if (!customUi) return
    var S = cast.framework.messages.PlayerState
    var state = player.getPlayerState()
    var shown = state !== S.IDLE
    var show = shown && (state !== S.PLAYING || Date.now() < osdUntil)
    osd.style.display = shown ? 'block' : 'none'
    osd.className = show ? 'on' : ''
    document.body.classList.toggle('osd', show)
    document.getElementById('osd-pause').className = state === S.PAUSED ? 'pause on' : 'pause'
    waitRing.style.display = state === S.BUFFERING || state === S.LOADING ? 'block' : 'none'
    if (!show) return
    var d = player.getDurationSec() || 0
    var t = player.getCurrentTimeSec() || 0
    document.getElementById('osd-title').textContent = title
    document.getElementById('osd-fill').style.width = (d > 0 ? Math.min(100, (t / d) * 100) : 0) + '%'
    document.getElementById('osd-now').textContent = mmss(t)
    document.getElementById('osd-total').textContent = mmss(d)
  }
  setInterval(paintOsd, 250)
  // The bar comes up for a moment when a video begins, plays again or is moved.
  ;['PLAYING', 'SEEKED', 'LOADED_DATA'].forEach(function (name) {
    var type = events.EventType[name]
    if (!type) return
    try { player.addEventListener(type, function () { osdUntil = Date.now() + 4000 }) } catch (e) {}
  })

  var options = new cast.framework.CastReceiverOptions()
  options.disableIdleTimeout = true
  options.customNamespaces = {}
  options.customNamespaces[NS] = cast.framework.system.MessageType.JSON
  try {
    options.playbackConfig = new cast.framework.PlaybackConfig()
    options.playbackConfig.autoResumeDuration = 3
  } catch (e) { say('Receptor: ' + e.message, 8000) }

  // ---- the app's messages: which subtitle, every subtitle it may be, and a line to show
  try {
    context.addCustomMessageListener(NS, function (e) {
      var m = e.data || {}
      if (m.type === 'subtitle') {
        cfg.active = typeof m.id === 'number' ? m.id : -1
        subsBox.textContent = ''
        fetchCues()
      } else if (m.type === 'subs') {
        // A subtitle that came after the load (the source's, found once the video was on): the whole list again.
        // The one shown is read only if it was not in the list before.
        var had = activeSub()
        cfg.subs = Array.isArray(m.subs) ? m.subs : []
        if (!had && activeSub()) fetchCues()
      } else if (m.type === 'text') {
        say(m.text || '', m.ms || 0)
      } else if (m.type === 'style') {
        look = { scale: m.scale || 100, delay: m.delay || 0, color: m.color || 'original', border: m.border || 'original', font: m.font || 'original' }
        applyLook()
      }
    })
  } catch (e) { say('Receptor: ' + e.message, 8000) }

  // Each one on its own: a name this version does not have is skipped (update also runs on a timer).
  ;['MEDIA_STATUS', 'PLAYING', 'PAUSE', 'BUFFERING', 'ENDED', 'PLAYER_LOAD_COMPLETE', 'REQUEST_STOP'].forEach(function (name) {
    var type = events.EventType[name]
    if (!type) return
    try { player.addEventListener(type, update) } catch (e) {}
  })
  if (events.EventType.ERROR) {
    try {
      // An error while one video is replaced by another is not the video's: it counts only if the
      // player is still idle a moment later.
      player.addEventListener(events.EventType.ERROR, function () {
        setTimeout(function () {
          var state = player.getPlayerState()
          if (state === cast.framework.messages.PlayerState.IDLE && Date.now() > holdUntil) {
            say('No se pudo reproducir este video en la tele.', 8000)
          }
        }, 2500)
      })
    } catch (e) {}
  }

  context.start(options)
  update()
  // What the events miss, this catches.
  setInterval(update, 500)

  // The receiver does not stay on for good (the TV's own idle timeout is off, so the mark stays up while the phone
  // prepares a video): with nothing playing it closes after a while, sooner if no phone is connected any more (the
  // app was closed, the phone left the Wi-Fi). The TV then goes back to its own screen.
  var IDLE_WITH_PHONE_MS = 30 * 60 * 1000
  var IDLE_ALONE_MS = 10 * 60 * 1000
  var idleSince = Date.now()
  setInterval(function () {
    var state
    try { state = player.getPlayerState() } catch (e) { return }
    if (state !== cast.framework.messages.PlayerState.IDLE) {
      idleSince = Date.now()
      return
    }
    var senders = 1
    try { senders = context.getSenders().length } catch (e) {}
    if (Date.now() - idleSince > (senders === 0 ? IDLE_ALONE_MS : IDLE_WITH_PHONE_MS)) {
      try { context.stop() } catch (e) {}
    }
  }, 30 * 1000)
})()
