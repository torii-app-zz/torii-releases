(function () {
  'use strict'
  var NS = 'urn:x-cast:app.torii'
  var context = cast.framework.CastReceiverContext.getInstance()
  var player = context.getPlayerManager()
  var events = cast.framework.events
  var idle = document.getElementById('idle')
  var note = document.getElementById('note')
  var subsBox = document.getElementById('subs')
  var picsBox = document.getElementById('pics')

  // What the app says of this video (it comes in the load): where in the episode the
  // run begins, and the subtitles to draw.
  var cfg = { start: 0, subs: [], active: -1, debug: false }
  var cues = []
  var complete = false
  var pollTimer = null
  // Which asking for lines is the last one: an answer to one before it (the video or the subtitle changed meanwhile) is
  // of something else, and is left.
  var asked = 0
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
    if (!sub) { asked++; cues = []; return }
    var mine = ++asked
    fetch(sub.url, { cache: 'no-store' })
      .then(function (r) { return r.text() })
      .then(function (body) {
        if (mine !== asked) return
        // A list that grows (JSON, from the phone as it makes the video) or a whole WebVTT file.
        var data = body.charAt(0) === '{' ? JSON.parse(body) : { cues: parseVtt(body), complete: true }
        cues = data.cues || []
        complete = !!data.complete
        if (!complete) pollTimer = setTimeout(fetchCues, 4000)
      })
      .catch(function () { if (mine === asked) pollTimer = setTimeout(fetchCues, 6000) })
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
  // Its picture is there: one on its way (or moved to another place) has its time already, and the line of that moment
  // showed over the screen that says it is being made ready.
  function pictured() {
    return begun && !video.seeking && document.getElementById('prep').style.display !== 'block'
  }
  // A Blu-ray's subtitles, drawn over the whole screen, where each says. The next one is brought before its time.
  var picsShown = ''
  function renderPictures(t) {
    var sub = activeSub()
    var base = sub ? sub.url.replace(/[^/]*$/, '') : ''
    var now = []
    var next = null
    for (var i = 0; i < cues.length; i++) {
      var c = cues[i]
      if (!c.p) continue
      if (c.s <= t && t < c.e) now.push(c)
      else if (c.s > t) { next = c; break }
    }
    if (next && next.s - t < 10 && !next.img) { next.img = new Image(); next.img.src = base + next.p }
    if (!pictured()) now = []
    var key = now.map(function (c) { return base + c.p }).join(' ')
    if (key === picsShown) return
    picsShown = key
    picsBox.textContent = ''
    now.forEach(function (c) {
      var img = new Image()
      img.src = base + c.p
      img.style.left = c.x * 100 + '%'
      img.style.top = c.y * 100 + '%'
      img.style.width = c.w * 100 + '%'
      img.style.height = c.h * 100 + '%'
      picsBox.appendChild(img)
    })
  }
  function render() {
    var t = episodeTime() - look.delay
    renderPictures(t)
    var out = []
    for (var i = 0; i < cues.length && pictured(); i++) {
      var c = cues[i]
      if (c.t && c.s <= t && t < c.e) out.push(String(c.t))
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
    begun = false
    loading = true
    played = true
    paintUpdate()
    osdUntil = Date.now() + 6000
    cfg = { start: data.start || 0, subs: data.subs || [], active: data.active === undefined ? -1 : data.active, debug: !!data.debug }
    cues = []
    complete = false
    subsBox.textContent = ''
    say('')
    preparing = ''
    holdUntil = Date.now() + 15000
    idle.className = 'off'
    fetchCues()
    // A picture that goes as it is comes in pieces of MP4 (the SDK's own word may not reach here).
    if (data.whole && request.media) {
      request.media.hlsSegmentFormat = cast.framework.messages.HlsSegmentFormat.FMP4
      request.media.hlsVideoSegmentFormat = cast.framework.messages.HlsVideoSegmentFormat.FMP4
    }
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
      if (state === cast.framework.messages.PlayerState.PLAYING) { say(''); begun = true }
      if (state === cast.framework.messages.PlayerState.PAUSED) begun = true
      paintPrep(state)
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
  // What plays, as the app tells it ('about'); an app that does not only gives the name with the load.
  var about = { name: '', line: '', episode: '', facts: '', text: '', who: [] }
  // The app makes a video ready (its "preparing" line), and what the load asked for has not shown its picture yet.
  var preparing = ''
  var loading = false
  var begun = false
  var PREPARING = 'Preparando el video…'
  var logoReady = false
  function pictures(id) { return document.querySelectorAll(id + ' img') }
  var logos = [].slice.call(pictures('#held')).concat([].slice.call(pictures('#prep-logo')), [document.getElementById('rest-logo')])
  var artBox = document.getElementById('prep-art')
  artBox.style.display = 'none'
  artBox.onload = function () { artBox.style.display = 'block' }
  artBox.onerror = function () { artBox.style.display = 'none' }
  logos[0].onload = function () { logoReady = true; repaint() }
  logos[0].onerror = function () { logoReady = false; repaint() }
  function setPicture(img, url) {
    if ((img.getAttribute('src') || '') === url) return false
    if (url) img.src = url
    else img.removeAttribute('src')
    return true
  }
  function web(url) { return typeof url === 'string' && url.indexOf('https://') === 0 ? url : '' }
  function tell(m) {
    var words = function (s) { return typeof s === 'string' ? s : '' }
    about = { name: words(m.name), line: words(m.line), episode: words(m.episode), facts: words(m.facts), text: words(m.text), who: Array.isArray(m.who) ? m.who : [] }
    if (setPicture(artBox, web(m.art))) artBox.style.display = 'none'
    for (var i = 0; i < logos.length; i++) if (setPicture(logos[i], web(m.logo)) && i === 0) logoReady = false
    repaint()
  }
  // An app that is not the last one is asked to update, only on the screen of a TV just connected (not after a video). The phone knows (its own look for updates)
  // and says so ('update'); those up to 0.31.0 say nothing at all, not even 'hello' as they connect, and are old for
  // sure. (So this goes out after an app that says it, never before: there must be one to update to.)
  // (Its 'hello' goes out as it connects: a second or two. One that came later still takes the card away.)
  var HELLO_WAIT_MS = 4000
  var greeted = false
  var outdated = false
  var played = false
  var phoneSince = 0
  function paintUpdate() {
    var senders = 0
    try { senders = context.getSenders().length } catch (e) {}
    if (!senders) phoneSince = 0
    else if (!phoneSince) phoneSince = Date.now()
    var silent = !greeted && senders > 0 && Date.now() - phoneSince > HELLO_WAIT_MS
    var on = !played && (outdated || silent)
    document.getElementById('update').className = on ? 'on' : ''
    // (The words go up to make room for it.)
    document.body.classList.toggle('outdated', on)
  }
  setInterval(paintUpdate, 500)

  // The time on the start screen and on a paused video: the TV's clock, in the phone's time zone once it says it (minutes ahead of UTC: some
  // TVs run their pages in UTC); until then, or from an app that does not say it, in the TV's own.
  var zone = null
  function hour(ms) {
    var at = new Date(ms + (zone === null ? -new Date(ms).getTimezoneOffset() : zone) * 60000)
    var two = function (n) { return (n < 10 ? '0' : '') + n }
    return two(at.getUTCHours()) + ':' + two(at.getUTCMinutes())
  }
  function paintClock() {
    var said = hour(Date.now())
    // (The start screen's, and the one over a paused video.)
    ;['clock', 'osd-clock'].forEach(function (id) {
      var clock = document.getElementById(id)
      if (clock.textContent !== said) clock.textContent = said
    })
  }
  paintClock()
  setInterval(paintClock, 1000)
  function repaint() {
    try { paintPrep(player.getPlayerState()) } catch (e) {}
  }
  // The screen of a video on its way: from the app's first word until its picture (or that it failed).
  function paintPrep(state) {
    var S = cast.framework.messages.PlayerState
    var coming = loading && !begun && (state !== S.IDLE || Date.now() < holdUntil)
    var on = (!!preparing && state !== S.PLAYING && state !== S.PAUSED) || coming
    var name = about.name || title
    document.getElementById('prep').style.display = on ? 'block' : 'none'
    if (!on) return
    document.getElementById('prep-logo').style.display = logoReady ? 'block' : 'none'
    document.getElementById('prep-name').style.display = logoReady || !name ? 'none' : 'block'
    document.getElementById('prep-bar').style.display = logoReady ? 'none' : 'block'
    document.getElementById('prep-name').textContent = name
    document.getElementById('prep-line').style.display = about.line ? 'block' : 'none'
    document.getElementById('prep-line').textContent = about.line
    document.getElementById('prep-how').textContent = preparing || PREPARING
  }
  function mmss(s) {
    s = Math.max(0, Math.floor(s || 0))
    var h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60
    return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (x < 10 ? '0' : '') + x
  }
  // When it ends, by the clock: paused, it moves on with the time. Worked out again it moves by up to a second: less
  // than this is the same end, so its minute does not go back and forth at its edge (as the app's endOf).
  var SAME_END_MS = 2500
  var end = 0
  function ends(left) {
    var rate = 1
    try { rate = player.getPlaybackRate() || 1 } catch (e) {}
    var at = Date.now() + (Math.max(0, left) / rate) * 1000
    if (Math.abs(at - end) >= SAME_END_MS) end = at
    return 'Termina a las ' + hour(end)
  }
  // Paused and left there: after a while the bar's heading gives way to what is on and how much is left. Moving it,
  // or anything else than a pause, brings the bar back (and a pause after it counts again).
  var REST_MS = 3000
  var pausedSince = 0
  function put(id, text) {
    var el = document.getElementById(id)
    if (el.textContent !== text) el.textContent = text
  }
  // "De Denis Villeneuve · Con Zendaya": the names stand out.
  var whoPut = ''
  function putWho(who) {
    var key = JSON.stringify(who)
    if (key === whoPut) return
    whoPut = key
    var el = document.getElementById('rest-who')
    el.textContent = ''
    for (var i = 0; i < who.length; i++) {
      if (!who[i] || !who[i].names) continue
      el.appendChild(document.createTextNode((el.firstChild ? ' · ' : '') + (who[i].label || '') + ' '))
      el.appendChild(document.createElement('b')).textContent = who[i].names
    }
  }
  // Every logo weighs the same, the wide and the tall ones (the app's own rule, lib/covers.ts `logoBox`), in hundredths of the screen's height.
  document.getElementById('rest-logo').onload = function () {
    var ratio = this.naturalWidth / this.naturalHeight
    if (!(ratio > 0)) return
    var h = Math.min(23, Math.max(10, Math.sqrt(1160 / ratio)))
    var w = Math.min(80, h * ratio)
    this.style.width = w + 'vh'
    this.style.height = w / ratio + 'vh'
  }
  function toGo(secs) {
    var all = Math.max(1, Math.ceil(secs / 60))
    var h = Math.floor(all / 60), m = all % 60
    return (all === 1 || all === 60 ? 'Queda ' : 'Quedan ') + (h ? h + ' h' + (m ? ' ' : '') : '') + (m ? m + ' min' : '')
  }
  function paintRest(d, t) {
    document.getElementById('rest-logo').style.display = logoReady ? 'block' : 'none'
    // (An app of before says only the name and one line.)
    put('rest-name', logoReady ? '' : about.name || title)
    put('rest-ep', about.episode || (about.facts ? '' : about.line))
    put('rest-facts', about.facts)
    put('rest-text', about.text)
    putWho(about.who)
    put('rest-left', d > 0 ? toGo(d - t) : '')
    put('rest-ends', d > 0 ? ends(d - t) : '')
  }
  function paintOsd() {
    if (!customUi) return
    var S = cast.framework.messages.PlayerState
    var state = player.getPlayerState()
    var shown = state !== S.IDLE
    var show = shown && (state !== S.PLAYING || Date.now() < osdUntil)
    osd.style.display = shown ? 'block' : 'none'
    // Its picture there and nothing on its way: the logo that waits, or the screen of a video being made ready, is
    // never under these words.
    if (state !== S.PAUSED || !pictured()) pausedSince = 0
    else if (!pausedSince) pausedSince = Date.now()
    var resting = pausedSince > 0 && Date.now() - pausedSince >= REST_MS
    osd.className = (show ? 'on' : '') + (state === S.PAUSED ? ' paused' : '') + (resting ? ' resting' : '')
    document.body.classList.toggle('resting', resting)
    document.body.classList.toggle('osd', show)
    var waiting = state === S.BUFFERING || state === S.LOADING
    document.getElementById('held').style.display = waiting && logoReady ? 'flex' : 'none'
    waitRing.style.display = waiting && !logoReady ? 'block' : 'none'
    if (!show) return
    var d = player.getDurationSec() || 0
    var t = player.getCurrentTimeSec() || 0
    if (resting) paintRest(d, t)
    document.getElementById('osd-title').textContent = about.name || title
    document.getElementById('osd-line').textContent = about.name ? about.line : ''
    document.getElementById('osd-fill').style.width = (d > 0 ? Math.min(100, (t / d) * 100) : 0) + '%'
    document.getElementById('osd-now').textContent = mmss(t)
    document.getElementById('osd-all').textContent = d > 0 ? mmss(d) : ''
    // (Of a movie or a file, as in the app: their line is the year, or none; an episode's says which it is.)
    var movie = about.name && (!about.line || /^\d{4}$/.test(about.line))
    document.getElementById('osd-ends').textContent = d > 0 && movie ? ends(d - t) : ''
  }
  setInterval(paintOsd, 250)
  // The bar comes up for a moment when a video begins, plays again or is moved.
  ;['PLAYING', 'SEEKED', 'LOADED_DATA'].forEach(function (name) {
    var type = events.EventType[name]
    if (!type) return
    try { player.addEventListener(type, function () { osdUntil = Date.now() + 4000; pausedSince = 0 }) } catch (e) {}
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
        // "Preparing" has a screen of its own; any other line shows over what there is.
        preparing = m.text === PREPARING ? m.text : ''
        say(preparing ? '' : m.text || '', m.ms || 0)
        repaint()
      } else if (m.type === 'hello') {
        greeted = true
        if (typeof m.utcOffset === 'number' && Math.abs(m.utcOffset) <= 14 * 60) zone = m.utcOffset
        paintUpdate()
        paintClock()
      } else if (m.type === 'update') {
        greeted = true
        outdated = !!m.available
        paintUpdate()
      } else if (m.type === 'plays') {
        // The phone asks whether this TV plays a film's own picture: as it is, its 4K and its HDR are whole.
        answer(m, e.senderId, Date.now() + 1800)
      } else if (m.type === 'about') {
        tell(m)
      } else if (m.type === 'style') {
        look = { scale: m.scale || 100, delay: m.delay || 0, color: m.color || 'original', border: m.border || 'original', font: m.font || 'original' }
        applyLook()
      }
    })
  } catch (e) { say('Receptor: ' + e.message, 8000) }

  // A TV just connected to may say no for a moment to what it plays: a no is looked at again before it is told
  // (the phone waits 2.5 s). 'why' is only for the phone's log.
  function answer(m, to, until) {
    var why = refuses(m)
    if (why > 1 && Date.now() < until) return setTimeout(function () { answer(m, to, until) }, 200)
    try { context.sendCustomMessage(NS, to, { type: 'plays', id: m.id, yes: !why, why: why }) } catch (x) {}
  }

  // 0: it plays it. 1: not a question. 2: not on this screen. 3: not in its player. 4: it could not be told.
  function refuses(m) {
    try {
      if (typeof m.codec !== 'string' || !(m.width > 0) || !(m.height > 0)) return 1
      if (!context.canDisplayType('video/mp4', m.codec, m.width, m.height, m.fps > 0 ? m.fps : 24)) return 2
      // (Its player has to take it too, with its light: PQ on a TV that cannot show it comes out grey.)
      var kind = 'video/mp4; codecs="' + m.codec + '"'
      return !window.MediaSource || MediaSource.isTypeSupported(kind + (m.hdr ? '; eotf=smpte2084' : '')) ? 0 : 3
    } catch (x) { return 4 }
  }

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
