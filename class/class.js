/* 완토 수업방 시험판 (2026-12-27 원장님 「돈 안 드는 방법으로 만들어봐」)
   소리·얼굴·교재는 기기끼리 바로 잇는다(WebRTC). 서로 찾을 때만 Supabase 실시간 채널을 쓴다.
   주소: /class/#r=방번호 (학생)  /class/#r=방번호&t=1 (선생님)  /class/ (로그인하고 선생님 방 고르기, #room=번호 는 그 방으로 바로) */
(function () {
'use strict';
var SB = 'https://guaqfsuwrvqjffmbiwpw.supabase.co', KEY = 'sb_publishable_0bsxx0fJt86WQFuuZeoH-g_9pxVxh-C';
var PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/legacy/build/';
var ICE = [{ urls: 'stun:stun.cloudflare.com:3478' }, { urls: 'stun:stun.l.google.com:19302' }], TURN = 'https://wanto-turn.perfecttoeic99.workers.dev/';
var MAX_PEOPLE = 5, MAX_FILE = 500 * 1024 * 1024, CHUNK = 16 * 1024;

var $ = function (s, r) { return (r || document).querySelector(s); };
var app = $('#app');
var ic = function (n) { return '<svg class="i" aria-hidden="true"><use href="#i-' + n + '"/></svg>'; };
var esc = function (t) { return String(t == null ? '' : t).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); };
var rid = function (n) { var a = new Uint8Array(n || 6); crypto.getRandomValues(a); return Array.from(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join(''); };
var store = function (k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } };

var hash = new URLSearchParams(location.hash.slice(1));
var ROOM = (hash.get('r') || '').replace(/[^a-z0-9]/gi, '').slice(0, 40);
var TEACHER = hash.get('t') === '1';
var uid; try { uid = sessionStorage.getItem('cls_uid') || rid(); sessionStorage.setItem('cls_uid', uid); } catch (e) { uid = rid(); }
var ME = { id: rid(8), uid: uid, name: '', role: TEACHER ? 't' : 's' };

var S = { mic: true, cam: true, screen: false, stream: null, shot: null, peers: {}, docs: [], files: {}, part: {}, strokes: {}, dead: {}, nb: { n: 0, id: null }, at: {}, cur: null, page: 1, zoom: 1, two: false, full: false,
  tool: null, last: 'pen', col: { pen: '#1f5fe0', hl: '#ffd60a' }, wd: { pen: 2, hl: 2 }, v: { n: 0 }, au: { id: null, play: false, t: 0, r: 1, n: 0, by: '', at: 0 }, chan: null, joined: false, start: 0, chatOpen: true, docsOpen: TEACHER };
var LOG = { drops: 0, down: 0, recv: 0, sent: 0, relay: false, direct: false, loss: [], rtt: [] };
window.__cls = { S: S, LOG: LOG, ME: ME, get au() { return auEl; }, get note() { return NOTE; } }; // 시험용

var toastT;
function toast(t, ms) { var e = $('#toast'); ($('dialog[open]') || document.body).append(e); e.textContent = t; e.hidden = false; clearTimeout(toastT); toastT = setTimeout(function () { e.hidden = true; }, ms || 3200); }

/* ───────── 첫 화면: 로그인 → 선생님 방 고르기 ─────────
   방 비밀번호는 서버 class_lobby() 가 들어갈 수 있는 사람에게만 준다. 시간 제한 없이 언제든 들어간다. */
var acc, LOBBY = null, watch = {}, inside = {}, pick = null, lobT;
function account() { return acc || (acc = window.supabase.createClient(SB, KEY)); }
var LOGO = '<img class="logo" src="logo.png" alt="완벽한토익">';
function viewLogin(msg) {
  app.innerHTML = '<div class="gate"><div>' + LOGO + '<h1>비대면 수업방</h1><p>완벽한토익 앱과 같은 아이디로 로그인해 주세요.</p><form id="lf" style="margin-top:20px"><label for="em">이메일</label><input type="email" id="em" autocomplete="username" required><label for="pw" style="margin-top:14px">비밀번호</label><input type="password" id="pw" autocomplete="current-password" required><p class="err" id="le" role="alert"></p><button class="go">로그인</button></form>' +
    '<div class="soc"><button class="sub" data-p="kakao">카카오로 로그인</button><button class="sub" data-p="google">구글로 로그인</button><button class="sub" data-p="apple">애플로 로그인</button></div></div></div>';
  if (msg) $('#le').textContent = msg;
  $('#lf').onsubmit = async function (e) {
    e.preventDefault(); var b = $('#lf button'); b.disabled = true; $('#le').textContent = '';
    var x = await account().auth.signInWithPassword({ email: $('#em').value.trim().toLowerCase(), password: $('#pw').value });
    if (x.error) { b.disabled = false; $('#le').textContent = /Invalid/.test(x.error.message) ? '이메일이나 비밀번호가 맞지 않아요.' : '로그인하지 못했어요. 인터넷을 확인하고 다시 눌러 주세요.'; return; }
    start();
  };
  app.querySelectorAll('[data-p]').forEach(function (b) { b.onclick = function () {
    var k = b.dataset.p, o = { redirectTo: location.origin + location.pathname }; if (k === 'kakao') o.scopes = 'profile_nickname account_email name phone_number';
    account().auth.signInWithOAuth({ provider: k, options: o }).then(function (x) { if (x.error) $('#le').textContent = '로그인 화면을 열지 못했어요. 다시 눌러 주세요.'; });
  }; });
}
/* 바로 잇지 못하는 인터넷(휴대폰 5G 등)에서만 쓰는 중계 서버. 임시 열쇠는 로그인한 사람에게만 준다.
   한쪽만 있어도 이어진다. 못 받으면 예전처럼 바로 잇기만 해 본다(12/27 원장님 5G 시험) */
var turnP = null;
function getTurn() {
  if (!turnP) turnP = (async function () {
    try { var u = (await account().auth.getSession()).data.session; if (!u) return; var x = await fetch(TURN, { method: 'POST', headers: { Authorization: 'Bearer ' + u.access_token } }), j = await x.json(); if (j.iceServers) ICE = ICE.slice(0, 2).concat(j.iceServers.filter(function (e) { return e.username; })); else turnP = null; }
    catch (e) { turnP = null; }
  })(); return turnP;
}
async function getLobby() { var x = await account().rpc('class_lobby'); if (x.error) throw x.error; return x.data; }
async function start() {
  app.innerHTML = '<div class="gate"><p>수업방을 여는 중이에요</p></div>';
  // 앱에서 넘어오면 한 번만 쓰는 열쇠(#k=)로 로그인을 이어 받는다. 주소에서는 바로 지운다. 안 되면 평소 로그인으로 간다
  var k = hash.get('k');
  if (k) { hash.delete('k'); history.replaceState(null, '', location.pathname); try { await account().auth.verifyOtp({ token_hash: k, type: 'magiclink' }); } catch (e) {} }
  try {
    if (!(await account().auth.getSession()).data.session) return viewLogin();
    LOBBY = await getLobby(); if (!LOBBY) return viewLogin('회원 정보를 찾지 못했어요. 다시 로그인해 주세요.'); if (LOBBY.role === 'student') ME.sid = (await account().auth.getSession()).data.session.user.id;
  } catch (e) {
    app.innerHTML = '<div class="gate"><div>' + LOGO + '<h1>수업방을 불러오지 못했어요</h1><p>인터넷을 확인하고 다시 눌러 주세요.</p><button class="go" id="rt">다시 불러오기</button></div></div>'; $('#rt').onclick = start; return;
  }
  getTurn(); viewLobby(hash.get('room'));
}
function isPad() { return /Android|iPad|iPhone/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1); }
/* 같은 선생님이 패드로도 들어오면 이 컴퓨터는 저절로 음원만 맡고, 패드가 나가면 원래대로 돌아온다 */
function share2() {
  if (ME.role !== 't' || isPad() || !S.joined) return; var P = Object.values(S.peers).filter(function (p) { return p.role === 't' && p.name === ME.name && p.st.pad; });
  if (!S.mode && P.some(function (p) { return p.live; })) {
    S.mode = { mic: S.mic, cam: S.cam }; S.mic = S.cam = false; applyMe();
    toast(S.snd && !S.sndQ ? '패드로도 들어오셨어요. 이 컴퓨터는 음원만 맡을게요. 울리지 않게 컴퓨터 소리를 줄여 주세요' : S.snd ? '패드로도 들어오셨어요. 이 컴퓨터는 음원만 맡을게요' : '패드로도 들어오셨어요. 이 컴퓨터는 음원만 맡을게요. 「소리 연결」을 눌러 음원 탭을 골라 주세요', 9000);
  } else if (S.mode && !P.length) { var o = S.mode; S.mode = null; S.mic = o.mic; S.cam = o.cam; applyMe(); toast('패드가 나갔어요. 이 컴퓨터의 마이크와 카메라를 다시 켰어요', 6000); }
}
function enterRoom(x) {
  clearInterval(lobT); Object.keys(watch).forEach(function (k) { account().removeChannel(watch[k]); }); watch = {};
  ROOM = x.key; TEACHER = !!(LOBBY.staff && (x.own || x.open)); ME.role = TEACHER ? 't' : 's'; S.docsOpen = TEACHER; ME.name = String(LOBBY.name || '').slice(0, 12) || '학생';
  history.replaceState(null, '', location.pathname + '#room=' + x.id); if (meter) { meter.stop(); meter = null; } enter();
}
var seoul = function (d, o) { return new Intl.DateTimeFormat('ko-KR', Object.assign({ timeZone: 'Asia/Seoul' }, o)).format(new Date(d)); };
var dayOf = function (d) { return seoul(d, { month: 'long', day: 'numeric', weekday: 'long' }); }, timeOf = function (d) { return seoul(d, { hour: 'numeric', minute: '2-digit', hour12: true }); };
function whenOf(d) { return dayOf(d) === dayOf(Date.now()) ? '오늘' : dayOf(d); }
function busy(x) { return (inside[x.id] || []).length > 0; }
function live2(x) { return (inside[x.id] || []).some(function (p) { return p.role === 't'; }) && inside[x.id].length > 1; }
function viewLobby(want) {
  var mine = LOBBY.rooms.filter(function (x) { return x.key; }); pick = mine.find(function (x) { return String(x.id) === want; }) || mine.find(function (x) { return x.own; }) || mine.slice().sort(function (a, b) { return next(a) === next(b) ? 0 : next(a) - next(b); })[0] || null;
  app.innerHTML = '<div class="lob"><aside>' + LOGO + '<h2>비대면 수업방</h2><div id="rl"></div>' + (LOBBY.staff ? '<button class="lbm" id="lbM">' + ic('folder-open-outline') + '자료실</button>' : '') + '<div class="who"><b>' + esc(LOBBY.name) + '</b><small>' + (LOBBY.staff ? '선생님으로 로그인' : '학생으로 로그인') + '</small><button id="lo">로그아웃</button></div></aside><section id="rm">' +
    (pick ? '<h1 id="rt"></h1><div class="in2"><div>' + CAM + '<p id="gp">카메라와 마이크를 쓴다는 창이 뜨면 「허용」을 눌러 주세요.</p><button class="sub" id="re" hidden>카메라와 마이크 다시 확인</button></div><div><div id="when"></div><button class="go" id="go" disabled>' + ic('videocam') + '수업방 들어가기</button><div id="les"></div></div></div>'
      : '<h1>아직 들어갈 수업방이 없어요</h1><p class="no">담당 선생님이 정해지면 여기에서 바로 들어갈 수 있어요.</p>') + manual(LOBBY.staff) + '</section></div>';
  if ($('#lbM')) $('#lbM').onclick = openLib;
  $('#lo').onclick = async function () { clearInterval(lobT); await account().auth.signOut({ scope: 'local' }); location.replace(location.pathname); };
  if (pick) { $('#re').onclick = camCheck; $('#go').onclick = function () { if (!pick) return; this.disabled = true; enterRoom(pick); }; camCheck(); }
  mine.forEach(function (x) {
    var ch = watch[x.id] = account().channel('class-' + x.key);
    ch.on('presence', { event: 'sync' }, function () { var st = ch.presenceState(), seen = {}; inside[x.id] = Object.keys(st).map(function (k) { return st[k][0]; }).filter(function (p) { return p && p.uid && !seen[p.uid] && (seen[p.uid] = 1); }); if ($('#rl')) paintLobby(); }).subscribe();
  });
  paintLobby(); lobT = setInterval(relobby, 60000);
}
/* 수업하는 방법. 단추 이름은 viewRoom() 과 같게 둘 것 */
function manual(st) {
  var li = function (i, t, d) { return '<li>' + ic(i) + '<div><b>' + t + '</b><p>' + d + '</p></div></li>'; }, q = function (t, d) { return '<dt>' + t + '</dt><dd>' + d + '</dd>'; };
  return '<div class="man"><h2>비대면 수업 하는 방법</h2><h3>수업 전에</h3><ol><li>아이패드와 맥은 사파리, 갤럭시탭은 크롬, 윈도우는 크롬이나 엣지로 열어요. 카톡 안에서 열지 말고 앱이나 홈페이지의 「비대면 수업」으로 들어와 주세요.</li><li>카메라와 마이크를 쓴다는 창이 뜨면 「허용」을 눌러요.</li><li>말할 때 마이크 옆 파란 칸이 움직이면 준비가 끝났어요. 이어폰을 쓰면 소리가 울리지 않아요. LC 수업은 꼭 이어폰으로 들어요.</li><li>「수업방 들어가기」를 눌러요.</li></ol><h3>수업 중에 쓰는 단추</h3><ul>' +
    (st ? li('folder-open-outline', '자료실', '우리 교재와 음원이 들어 있어요. 「자료실에서 꺼내기」로 고르면 학생 화면에도 바로 보여요. 책과 음원은 칸이 따로 있고, 「폴더 만들기」로 출판사별로 나눌 수 있어요. 자주 쓰는 내 자료는 「내 자료」에 한 번만 넣어 두면 다음 수업에도 꺼내 쓸 수 있고, 다른 선생님과 학생은 볼 수 없어요.') + li('document-text-outline', '이어서 하기', '자료실에서 꺼낸 책과 보던 쪽, 필기는 학생마다 따로 저절로 저장돼요. 다음 수업에 그 학생이 들어오면 보던 곳이 그대로 열려요. 지울 때는 「자료」 목록에서 책 옆 휴지통을 두 번 눌러요.') + li('add', '올리기', '교재 PDF나 사진을 올리면 학생 화면에도 바로 보여요. 쪽을 넘기거나 화면을 옮기면 학생 화면도 똑같이 움직여요. 학생이 옮겨도 같이 움직여요.') + li('musical-notes-outline', 'LC 음원', '「올리기」로 mp3를 올리면 위에 재생 막대가 생겨요. 틀거나 멈추면 학생 기기도 같이 움직여요. 학생도 틀고 멈출 수 있어요.') + li('volume-high-outline', '소리 연결', '컴퓨터에서만 보여요. ETS 웹처럼 다른 탭에서 트는 소리를 학생에게 들려줘요. 먼저 그 탭을 열어 두고, 「소리 연결」을 눌러 그 탭을 고르고 「탭 오디오도 공유」를 켜세요. 학생은 보던 책을 그대로 봐요.') + li('pencil', '펜', '펜, 형광펜, 지우개를 고르고 교재 위에 바로 써요. 학생이 쓴 것도 보여요.') + li('easel-outline', '빈 칠판', '왼쪽 「자료」 목록 맨 아래에 있어요. 따로 써서 설명할 때 좋아요.') + li('desktop-outline', '화면 공유', '내 화면을 그대로 보여 줘요. 지금은 컴퓨터에서만 돼요.') + li('chatbubble-outline', '채팅', '단어나 문장을 글로 보낼 때 써요.') + li('exit-outline', '수업 끝내기', '두 번 누르면 학생 화면도 같이 끝나요.')
      : li('add', '올리기', '숙제 사진이나 PDF를 올리면 선생님이 바로 볼 수 있어요.') + li('musical-notes-outline', 'LC 음원', 'mp3도 「올리기」로 올려요. 위에 생긴 막대로 틀고 멈추면 선생님과 같이 들려요.') + li('pencil', '펜', '펜, 형광펜, 지우개로 교재 위에 써요. 선생님도 같이 봐요.') + li('folder-open-outline', '자료', '교재를 고르거나 쪽을 넘기면 선생님 화면도 똑같이 움직여요.') + li('mic', '마이크', '눌러서 내 소리를 끄고 켜요.') + li('chatbubble-outline', '채팅', '궁금한 것을 글로 보낼 때 써요.') + li('exit-outline', '나가기', '수업이 끝나면 두 번 눌러 나가요.')) +
    '</ul><h3>잘 안 될 때</h3><dl>' + q('소리가 안 들려요', '기기 소리를 키우고 화면을 한 번 눌러 보세요. 블루투스 이어폰이 다른 기기에 연결돼 있는지도 봐 주세요.') + q('내 소리나 얼굴이 안 나가요', '아래 「마이크」와 「카메라」가 꺼져 있는지 보고, 전화나 다른 화상 앱은 꺼 주세요.') + q('화면이 멈췄어요', '새로고침하고 「수업방 들어가기」를 다시 누르면 하던 수업으로 돌아가요.') + '</dl>' +
    '<div class="ask"><p><b>그래도 안 되면 바로 물어봐 주세요</b><br>카카오톡 채널 「완벽한토익」에서 도와드려요.</p><a class="sub" href="https://pf.kakao.com/_JCLYG/chat" target="_blank" rel="noopener">카카오톡으로 문의하기</a></div></div>';
}
async function relobby() { if (!$('#rl') || document.hidden) return; try { var n = await getLobby(); if (n && $('#rl')) { LOBBY = n; pick = pick && n.rooms.find(function (x) { return x.id === pick.id && x.key; }); paintLobby(); } } catch (e) {} }
document.addEventListener('visibilitychange', relobby);
function next(x) { return x.lessons && x.lessons[0] ? +new Date(x.lessons[0].at) : Infinity; }
function paintLobby() {
  var st = LOBBY.staff;
  $('#rl').innerHTML = LOBBY.rooms.map(function (x) {
    var t = !x.key ? '' : live2(x) ? '수업 중' : busy(x) ? '들어와 있음' : st ? '비어 있음' : '내 선생님';
    return '<button data-id="' + x.id + '"' + (x.key ? '' : ' disabled') + (pick && pick.id === x.id ? ' aria-current="true"' : '') + '>' + ic('videocam') + '<span>' + esc(x.name) + '</span><small' + (busy(x) ? ' class="on"' : '') + '>' + t + '</small></button>' +
      (st && busy(x) ? '<p>' + inside[x.id].map(function (p) { return esc(String(p.name || '').slice(0, 12)); }).join(', ') + '</p>' : '');
  }).join('');
  $('#rl').querySelectorAll('button').forEach(function (b) { b.onclick = function () { pick = LOBBY.rooms.find(function (x) { return x.id === +b.dataset.id; }); paintLobby(); if (innerWidth <= 700) $('#rm').scrollIntoView(); }; });
  var x = pick; if (!$('#go')) return; $('#go').hidden = !x; if (!x) { $('#rt').textContent = '지금은 들어갈 수 없는 방이에요'; $('#when').innerHTML = $('#les').innerHTML = ''; return; }
  var L = x.lessons || [], n = L[0], min = n ? Math.ceil((new Date(n.at) - Date.now()) / 60000) : 0, b = '언제든 들어갈 수 있어요';
  if (live2(x)) b = st ? '지금 수업 중이에요. 들어가면 같이 볼 수 있어요' : '지금 수업 중이에요. 같이 듣는 수업이면 바로 들어가세요';
  else if (n && min <= 0) b = '지금 수업 시간이에요';
  else if (n && min <= 180) b = (min >= 60 ? Math.floor(min / 60) + '시간 ' : '') + (min % 60 ? min % 60 + '분 ' : '') + '뒤에 시작해요';
  $('#rt').textContent = x.name + ' 수업방';
  $('#when').innerHTML = n ? '<p>' + whenOf(n.at) + (st ? ' ' + esc(n.who) + '님 수업' : ' 수업') + '</p><b>' + timeOf(n.at) + '</b><p>' + b + '</p>' : '<b class="s">' + (st ? '오늘 남은 수업이 없어요' : '잡힌 수업이 없어요') + '</b><p>' + b + '</p>';
  L = L.slice(1); $('#les').innerHTML = L.length ? '<h2>' + (st ? '오늘 남은 수업' : '다음 수업') + '</h2><div class="tb">' + L.map(function (l) { return '<div><b>' + (st ? esc(l.who) : whenOf(l.at)) + '</b><em>' + timeOf(l.at) + '</em></div>'; }).join('') + '</div>' : '';
}

/* ───────── 들어가기 전 확인 ───────── */
var meter;
function levelOf(stream, cb) {
  var AC = window.AudioContext || window.webkitAudioContext, t = stream && stream.getAudioTracks()[0];
  if (!AC || !t) return null;
  try {
    var ac = new AC(), an = ac.createAnalyser(); an.fftSize = 512;
    ac.createMediaStreamSource(new MediaStream([t])).connect(an);
    var buf = new Float32Array(an.fftSize);
    var iv = setInterval(function () { an.getFloatTimeDomainData(buf); var s = 0; for (var i = 0; i < buf.length; i++) s += buf[i] * buf[i]; cb(Math.sqrt(s / buf.length)); }, 120);
    return { ac: ac, stop: function () { clearInterval(iv); ac.close().catch(function () {}); } };
  } catch (e) { return null; }
}
var A_OPT = { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: { ideal: 1 }, sampleRate: { ideal: 48000 } };
var V_OPT = { width: { ideal: 960 }, height: { ideal: 720 }, frameRate: { ideal: 24, max: 30 }, facingMode: 'user' };
async function getMedia() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return { stream: new MediaStream(), err: 'unsupported' };
  try { return { stream: await navigator.mediaDevices.getUserMedia({ audio: A_OPT, video: V_OPT }) }; } catch (e) {
    var err = e.name, st = new MediaStream();
    try { (await navigator.mediaDevices.getUserMedia({ audio: A_OPT })).getTracks().forEach(function (t) { st.addTrack(t); }); } catch (x) { err = x.name; }
    if (!st.getAudioTracks().length) try { (await navigator.mediaDevices.getUserMedia({ video: V_OPT })).getTracks().forEach(function (t) { st.addTrack(t); }); } catch (x) {}
    return { stream: st, err: err };
  }
}
/* 완토 아이디로 로그인돼 있으면 그 이름으로 들어간다. 학생 아이디는 선생님 주소로 와도 학생이다 */
async function whoAmI() {
  try {
    var c = account(), u = (await c.auth.getSession()).data.session; if (!u) return null;
    var r = await c.from('profiles').select('name,role').eq('id', u.user.id).maybeSingle(); return r.data && r.data.name ? r.data : null;
  } catch (e) { return null; }
}
var CAM = '<div class="pv"><span id="pvt">카메라를 켜는 중이에요</span><video id="pv" autoplay playsinline muted hidden></video></div>' +
    '<div class="chk"><div id="c1">' + ic('videocam') + '<span>카메라 확인 중</span></div><div id="c2">' + ic('mic') + '<span>마이크 확인 중</span></div></div>';
async function camCheck() {
  $('#re').hidden = true; $('#go').disabled = true; if (S.stream) S.stream.getTracks().forEach(function (t) { t.stop(); });
  var m = await getMedia(); S.stream = m.stream; if (!$('#pv')) return;
  var v = S.stream.getVideoTracks()[0], a = S.stream.getAudioTracks()[0];
  var set = function (id, ok, t) { var e = $(id); e.className = ok ? 'ok' : 'no'; e.innerHTML = ic(ok ? 'checkmark-circle' : 'alert-circle') + '<span>' + t + '</span>'; };
  set('#c1', v, v ? '카메라 잘 보여요' : '카메라가 안 켜졌어요. 없이도 들어갈 수 있어요');
  set('#c2', a, a ? '말해 보세요' : '마이크가 안 켜졌어요. 이대로면 내 소리가 안 들려요');
  if (v) { $('#pv').srcObject = S.stream; $('#pv').hidden = false; } else $('#pvt').textContent = '카메라 없음';
  if (a) {
    $('#c2').insertAdjacentHTML('beforeend', '<div class="lv">' + '<i></i>'.repeat(12) + '</div>');
    if (meter) meter.stop();
    meter = levelOf(S.stream, function (l) { var b = document.querySelectorAll('.lv i'), n = Math.min(12, Math.round(l * 90)); b.forEach(function (x, i) { x.className = i < n ? 'f' : ''; }); });
  }
  if (m.err) { $('#re').hidden = false; $('#gp').hidden = false; $('#gp').textContent = m.err === 'NotAllowedError' ? '카메라나 마이크가 막혀 있어요. 주소창 옆 설정에서 허용으로 바꾸고 아래 버튼을 눌러 주세요.' : m.err === 'unsupported' ? '이 화면에서는 카메라를 쓸 수 없어요. 사파리나 크롬으로 열어 주세요.' : '카메라나 마이크를 다른 앱이 쓰고 있는지 봐 주세요.'; }
  else if (LOBBY) $('#gp').hidden = true;
  $('#go').disabled = false;
}
function toLobby() { history.replaceState(null, '', location.pathname); location.reload(); }
async function viewGate() {
  var who = await Promise.race([whoAmI(), new Promise(function (r) { setTimeout(r, 4000); })]);
  if (who && (who.role === 'student' || who.role === 'parent')) { TEACHER = false; ME.role = 's'; S.docsOpen = false; }
  app.innerHTML = '<div class="gate"><div>' + LOGO + '<h1>들어가기 전에 확인해요</h1><p id="gp">카메라와 마이크를 쓴다는 창이 뜨면 「허용」을 눌러 주세요.</p>' +
    CAM +
    (who ? '<p id="hi" style="color:var(--ink);font-weight:700;font-size:17px"></p>' : '<label for="nm">이름</label>') + '<input type="text" id="nm" maxlength="12" autocomplete="off"' + (who ? ' hidden' : '') + '><button class="go" id="go" disabled>수업 들어가기</button><button class="sub" id="re" hidden>카메라와 마이크 다시 확인</button></div></div>';
  var nm = $('#nm'); if (who) $('#hi').textContent = who.name + (TEACHER ? ' 선생님으로 들어가요' : '님으로 들어가요'); nm.value = who ? who.name.slice(0, 12) : store('cls_name_' + ME.role) || (TEACHER ? '선생님' : '');
  $('#re').onclick = camCheck;
  $('#go').onclick = function () {
    ME.name = nm.value.trim() || (TEACHER ? '선생님' : '학생'); store('cls_name_' + ME.role, ME.name);
    if (meter) { meter.stop(); meter = null; } this.disabled = true; enter();
  };
  await camCheck();
}

/* ───────── 서로 찾기(신호) ───────── */
var sb;
function signal(to, m) { m.to = to; m.from = ME.id; if (S.chan) S.chan.send({ type: 'broadcast', event: 'sig', payload: m }); }
async function enter() {
  await Promise.race([getTurn(), new Promise(function (r) { setTimeout(r, 5000); })]); if (S.joined) return;
  viewRoom(); S.joined = true; S.start = Date.now(); wake();
  sb = window.supabase.createClient(SB, KEY, { auth: { persistSession: false, storageKey: 'cls-anon' } });
  openChannel(); setInterval(tick, 1000); setInterval(stats, 4000);
  addEventListener('online', function () { comeBack(true); });
  document.addEventListener('visibilitychange', function () { if (document.hidden) goAway(); else comeBack(); });
  addEventListener('pagehide', function () { if (S.chan && S.joined) S.chan.send({ type: 'broadcast', event: 'sig', payload: { from: ME.id, to: '*', k: 'bye' } }); });
}
/* 다른 탭이나 앱에 다녀올 때(12/30 원장님): 나갈 때 상대에게 알리고, 돌아오면 신호 길·마이크·카메라·소리를 차례로 되살린다.
   오래 비웠으면 신호 길이 죽어 있어도 바로 알 수 없어 새로 연다. */
var awayAt = 0, tickAt = 0, medTry = 0, medBad = 0, medBusy = false;
function goAway() { awayAt = awayAt || Date.now(); sayMe(); noteFlush(); }
function comeBack(net) {
  if (!S.joined) return; var gone = awayAt ? Date.now() - awayAt : 0; awayAt = 0; medTry = medBad = 0; wake(); sayMe();
  document.querySelectorAll('audio,video').forEach(function (m) { if (m.srcObject && m.paused) play(m); });
  if (net || gone > 20000 || !S.sig || Object.values(S.peers).some(function (q) { return !q.live; })) reopen();
  reviveAll();
}
var openAt = 0;
function reopen() { if (Date.now() - openAt < 3000) return; openAt = Date.now(); var o = sb; sb = window.supabase.createClient(SB, KEY, { auth: { persistSession: false, storageKey: 'cls-anon' } }); S.sig = false; openChannel(); setTimeout(function () { o.removeAllChannels().catch(function () {}); }, 1500); }
function openChannel() {
  var ch = S.chan = sb.channel('class-' + ROOM, { config: { presence: { key: ME.id }, broadcast: { self: false } } }), first = true;
  ch.on('broadcast', { event: 'sig' }, function (e) { if (S.chan === ch) onSignal(e.payload || {}); });
  ch.on('presence', { event: 'sync' }, function () { if (S.chan !== ch) return;
    var st = ch.presenceState(), all = Object.keys(st).map(function (k) { return Object.assign({ id: k }, st[k][0]); });
    var others = all.filter(function (p) { return p.id !== ME.id && p.uid !== ME.uid; });
    if (first) { first = false; if (others.length >= MAX_PEOPLE && !S.inside) { S.joined = false; S.stream.getTracks().forEach(function (t) { t.stop(); }); sb.removeChannel(ch); app.innerHTML = '<div class="gate"><div><h1>방이 꽉 찼어요</h1><p>한 방에 다섯 명까지 들어올 수 있어요.</p></div></div>'; return; }
      S.inside = true; ch.track({ uid: ME.uid, name: ME.name, role: ME.role, sid: ME.sid }); }
    others.forEach(function (p) {
      Object.values(S.peers).forEach(function (q) { if (q.uid === p.uid && q.id !== p.id && !st[q.id]) dropPeer(q.id); });
      var q = S.peers[p.id]; if (!q) addPeer(p); else q.here = Date.now();
    });
    Object.values(S.peers).forEach(function (q) { q.inRoom = !!st[q.id]; });
    paintWarn();
  });
  ch.subscribe(function (s) { if (S.chan !== ch) return;
    S.sig = s === 'SUBSCRIBED';
    if (S.sig && !first) ch.track({ uid: ME.uid, name: ME.name, role: ME.role, sid: ME.sid });
  });
}

/* ───────── 기기끼리 잇기 ─────────
   id 가 큰 쪽이 늘 먼저 건다. 통로는 처음부터 네 개(목소리·얼굴·공유 화면·공유 소리)를 만들어 두고
   켜고 끌 때는 내용만 갈아 끼운다 → 수업 중에 다시 협상할 일이 없어 덜 끊긴다. */
function addPeer(p) {
  var q = S.peers[p.id] = { id: p.id, uid: p.uid, name: String(p.name || '').slice(0, 12), role: p.role, sid: p.role === 's' && /^[0-9a-f-]{36}$/.test(p.sid) ? p.sid : '', lead: ME.id > p.id, gen: 0, st: { mic: true, cam: true, screen: false }, inRoom: true, here: Date.now(), q: [], out: [], was: false };
  buildTiles(); if (q.lead) connect(q); else { signal(q.id, { k: 'hi' }); }
  return q;
}
function mkPc(q) {
  if (q.pc) { q.pc.onconnectionstatechange = q.pc.onicecandidate = null; q.pc.close(); }
  var pc = q.pc = new RTCPeerConnection({ iceServers: ICE, bundlePolicy: 'max-bundle', iceTransportPolicy: hash.get('relay') === '1' ? 'relay' : 'all' }); q.q = []; q.out = []; q.rq = []; q.sending = false; q.born = Date.now(); q.live = false;
  pc.onicecandidate = function (e) { if (e.candidate) signal(q.id, { k: 'ice', g: q.gen, c: e.candidate.toJSON() }); };
  pc.onconnectionstatechange = function () { if (q.pc === pc) onState(q); };
  pc.ondatachannel = function (e) { bindDc(q, e.channel); };
  return pc;
}
async function connect(q) {
  q.gen = Date.now(); var pc = mkPc(q);
  bindDc(q, pc.createDataChannel('d')); bindDc(q, pc.createDataChannel('f'));
  ['audio', 'video', 'video', 'audio'].forEach(function (k) { pc.addTransceiver(k, { direction: 'sendrecv' }); });
  plug(q);
  try { await pc.setLocalDescription(await pc.createOffer()); signal(q.id, { k: 'offer', g: q.gen, d: pc.localDescription.sdp }); } catch (e) { console.warn('offer', e); }
}
async function restart(q) {
  if (!q.pc || q.pc.signalingState === 'closed') return connect(q);
  try { await q.pc.setLocalDescription(await q.pc.createOffer({ iceRestart: true })); signal(q.id, { k: 'offer', g: q.gen, d: q.pc.localDescription.sdp }); } catch (e) { connect(q); }
}
function tx(q, i) { return q.pc.getTransceivers()[i]; }
function cur(kind) { return S.stream ? (kind === 'a' ? S.stream.getAudioTracks() : S.stream.getVideoTracks())[0] || null : null; }
function plug(q) {
  var t = [cur('a'), S.cam ? cur('v') : null, S.shot && S.shot.getVideoTracks()[0] || null, sndTrack()];
  t.forEach(function (tr, i) {
    var x = tx(q, i); if (!x) return;
    if (x.sender.track !== tr) x.sender.replaceTrack(tr).catch(function () {});
  });
  q.ms = new MediaStream([tx(q, 1).receiver.track]); q.ss = new MediaStream([tx(q, 2).receiver.track]); q.as = new MediaStream([tx(q, 0).receiver.track]); q.sa = new MediaStream([tx(q, 3).receiver.track]);
  attach(q);
}
function tune(q) { // 소리 96k. 둘이면 얼굴·화면을 선명하게, 사람이 늘면 나눠 쓴다. 인터넷이 약하면 얼굴 화질부터 낮아지고 소리는 지킨다
  var n = Object.keys(S.peers).length, cam = n < 2 ? 1500e3 : n < 3 ? 800e3 : 450e3, shot = n < 2 ? 3000e3 : n < 3 ? 2000e3 : 1500e3;
  [[0, 96e3], [1, cam, n < 2 ? 1 : 1.5], [2, shot], [3, 128e3]].forEach(function (r) {
    var s = tx(q, r[0]) && tx(q, r[0]).sender; if (!s) return; var p = s.getParameters(); if (!p.encodings || !p.encodings.length) return;
    p.encodings[0].maxBitrate = r[1]; if (r[2]) p.encodings[0].scaleResolutionDownBy = r[2]; if (r[0] === 0) { p.encodings[0].priority = 'high'; p.encodings[0].networkPriority = 'high'; } s.setParameters(p).catch(function () {});
  });
}
function tuneAll() { Object.values(S.peers).forEach(function (q) { if (q.live && q.pc) tune(q); }); }
function hifi(sdp) { // 상대가 보낼 소리 품질을 올려 달라고 적는다(그냥 두면 전화 음질로 잡힌다)
  var m = /a=rtpmap:(\d+) opus\/48000/i.exec(sdp); if (!m) return sdp;
  return sdp.replace(new RegExp('a=fmtp:' + m[1] + ' [^\\r\\n]*', 'g'), function (l) { return l.replace(/;?\s*(maxaveragebitrate|maxplaybackrate|useinbandfec)=\d+/g, '') + ';useinbandfec=1;maxplaybackrate=48000;maxaveragebitrate=128000'; });
}
async function onSignal(m) {
  if (!S.joined || !m.from || (m.to !== ME.id && m.to !== '*')) return;
  var q = S.peers[m.from];
  if (m.k === 'bye') { if (q) { dropPeer(q.id); toast(q.name + ' 님이 나갔어요'); } return; }
  if (!q) return;
  try {
    if (m.k === 'hi') { if (q.lead && (!q.pc || !q.pc.remoteDescription)) connect(q); return; }
    if (m.k === 'again') { if (q.lead && Date.now() - (m.fresh ? q.born || 0 : q.tried || 0) > 2500) { q.tried = Date.now(); m.fresh ? connect(q) : restart(q); } return; }
    if (m.k === 'offer') {
      if (m.g < q.gen) return;
      if (m.g === q.gen && q.pc && q.pc.signalingState === 'closed') { signal(q.id, { k: 'again', fresh: true }); return; }
      if (m.g !== q.gen || !q.pc) { q.gen = m.g; mkPc(q); }
      var pc = q.pc, fresh = !pc.remoteDescription;
      await pc.setRemoteDescription({ type: 'offer', sdp: hifi(m.d) });
      if (fresh) { pc.getTransceivers().forEach(function (t) { t.direction = 'sendrecv'; }); plug(q); }
      await pc.setLocalDescription(await pc.createAnswer()); signal(q.id, { k: 'answer', g: q.gen, d: pc.localDescription.sdp }); flushIce(q);
    } else if (m.k === 'answer' && m.g === q.gen && q.pc.signalingState === 'have-local-offer') { await q.pc.setRemoteDescription({ type: 'answer', sdp: hifi(m.d) }); flushIce(q); }
    else if (m.k === 'ice' && m.g >= q.gen && !(m.g === q.gen && q.pc && q.pc.signalingState === 'closed')) { if (m.g === q.gen && q.pc && q.pc.remoteDescription) await q.pc.addIceCandidate(m.c); else q.q.push(m); }
  } catch (e) { console.warn('signal', m.k, e); }
}
function flushIce(q) { var l = q.q; q.q = []; l.forEach(function (m) { if (m.g === q.gen) q.pc.addIceCandidate(m.c).catch(function () {}); }); }
function onState(q) {
  var s = q.pc.connectionState;
  if (s === 'connected') { if (q.downAt) { LOG.down += Date.now() - q.downAt; q.downAt = 0; toast('다시 연결됐어요'); } q.live = true; q.was = true; tuneAll(); buildTiles(); }
  else if (s === 'disconnected' || s === 'failed') { if (q.live) { q.live = false; q.downAt = Date.now(); LOG.drops++; buildTiles(); } }
  paintWarn();
}
function revive(q, hard) {
  if (q.lead) { q.tried = Date.now(); hard ? connect(q) : restart(q); } else { q.tried = Date.now(); signal(q.id, { k: 'again', fresh: !!hard }); }
}
function reviveAll() { Object.values(S.peers).forEach(function (q) { if (!q.live) revive(q); }); }
function tick() {
  var now = Date.now(), slept = tickAt && now - tickAt > 15000; tickAt = now; if (slept && !document.hidden) comeBack(true); // 기기가 잠들었다 깬 것
  if (!document.hidden) mediaCheck(now);
  var m = Math.floor((now - S.start) / 60000), e = $('#tm'); if (e) e.textContent = m ? m + '분째 수업 중' : '방금 시작';
  Object.values(S.peers).forEach(function (q) {
    if (q.live) return;
    var since = now - (q.downAt || q.born || q.here), last = now - (q.tried || q.born || q.here);
    if (!q.inRoom && since > 40000) return dropPeer(q.id);
    if (last > (q.downAt ? 3500 : 8000)) revive(q, !q.was || since > 15000);
  });
  noteSync(); if (NOTE && S.start && Math.floor(now / 1000) % 6 === 0) noteFlush(); ensure(doc()); ensure(S.docs.find(function (d) { return d.id === S.au.id; }));
  askAll(); Object.keys(RG).forEach(askBlk); if (S.au.play && auReady() && auEl.paused && !auEl.ended && !auTap) auApply(true); // 전화 등으로 멈췄으면 다시 맞춘다
  paintWarn();
}
function dropPeer(id) { var q = S.peers[id]; if (!q) return; if (q.downAt) { if (q.inRoom) LOG.down += Date.now() - q.downAt; else LOG.drops--; } delete S.peers[id]; if (q.pc) { q.pc.onconnectionstatechange = null; q.pc.close(); } if (q.vad) q.vad.stop(); [q.ae, q.se].forEach(function (a) { if (a) a.remove(); }); tuneAll(); buildTiles(); paintShot(); paintWarn(); }

/* 카메라·마이크가 운영체제 때문에 꺼졌으면 다시 켠다(아이패드에서 전화 오거나 다른 앱을 볼 때) */
function deadTrack(t) { return !!t && (t.readyState !== 'live' || t.muted); }
function mediaCheck(now) { // 끊긴 것만 다시 켠다. 살아 있어도 소리가 막힌 것(muted)은 3초 기다려 보고, 세 번까지만
  var bad = deadTrack(cur('a')) || S.cam && deadTrack(cur('v')); if (!bad) { medBad = 0; return; }
  medBad = medBad || now; if (medBusy || medTry >= 3 || now - medBad < 3000) return; medTry++; medBad = 0; reviveMedia();
}
async function reviveMedia() {
  var a = cur('a'), v = cur('v'), na = deadTrack(a), nv = S.cam && deadTrack(v); if (medBusy || !na && !nv) return; medBusy = true;
  try {
    for (var k = 0; k < 2; k++) { if (k ? !nv : !na) continue; var old = k ? v : a, m;
      try { m = await navigator.mediaDevices.getUserMedia(k ? { video: V_OPT } : { audio: A_OPT }); } catch (e) { continue; }
      if (!S.joined || S.stream.getTracks().indexOf(old) < 0) { m.getTracks().forEach(function (t) { t.stop(); }); continue; }
      S.stream.removeTrack(old); old.stop(); S.stream.addTrack(m.getTracks()[0]); applyMe();
    }
  } finally { medBusy = false; }
}
function sayMe() { cast({ t: 'st', mic: S.mic && !!cur('a'), cam: S.cam && !!cur('v'), screen: !!S.shot, pad: isPad(), away: document.hidden }); }
function applyMe() {
  var a = cur('a'); if (a) a.enabled = S.mic;
  Object.values(S.peers).forEach(function (q) { if (q.pc && tx(q, 0)) [cur('a'), S.cam ? cur('v') : null].forEach(function (t, i) { tx(q, i).sender.replaceTrack(t).catch(function () {}); }); });
  sayMe(); buildTiles(); paintBar();
}
var lock; async function wake() { try { if (navigator.wakeLock) lock = await navigator.wakeLock.request('screen'); } catch (e) {} }

/* ───────── 주고받기(교재·펜·채팅) ───────── */
function bindDc(q, dc) {
  if (dc.label === 'd') {
    q.d = dc;
    dc.onopen = function () { if (q.d !== dc) return; q.want = {};
      q.held = held(q); hello(q); say(q, { t: 'st', mic: S.mic && !!cur('a'), cam: S.cam && !!cur('v'), screen: !!S.shot, pad: isPad(), away: document.hidden }); noteSync(); };
    dc.onmessage = function (e) { if (typeof e.data !== 'string') return; try { onMsg(q, JSON.parse(e.data)); } catch (x) { console.warn('msg', x); } };
  } else { q.f = dc; dc.binaryType = 'arraybuffer'; dc.bufferedAmountLowThreshold = 256 * 1024; dc.onmessage = function (e) { onFile(q, e.data); }; dc.onopen = function () { pump(q); }; }
}
function hello(q) { var h = q.held; say(q, { t: 'hello', v: 2, rg: !h && noteOn() ? S.docs.filter(function (d) { return d.kind !== 'blank' && canLib(d.id); }).map(function (d) { return d.id; }) : [], name: ME.name, role: ME.role, nb: h ? null : nbMsg(), docs: h ? [] : S.docs.map(meta), view: !h && S.v.n ? S.v : null, have: h ? [] : Object.keys(S.files), au: !h && S.au.n ? auMsg() : null }); if (!h) sendInk(q); }
var LESSON = /^(ink|pt|del|doc|view|au|have|rg|tk|nb|rm)$/; // 노트가 정해지기 전 학생에게는 안 보내고, 옛 노트를 보는 기기 것은 안 받는다
function say(q, m) { if (q.d && q.d.readyState === 'open') try { q.d.send(JSON.stringify(m)); } catch (e) {} }
function cast(m) { Object.values(S.peers).forEach(function (q) { if (!(q.held && LESSON.test(m.t))) say(q, m); }); }
function peekNow() { if (S.cur && canPeek(doc()) && !$('#paper') && !$('#pk')) openPage(); } // 기다리던 책을 줄 사람이 생기면 바로 연다
var meta = function (d) { return { id: d.id, kind: d.kind, name: d.name, pages: d.pages, size: d.size, by: d.by, mime: d.mime }; };
var allInk = function () { return [].concat.apply([], Object.values(S.strokes)); };
function sendInk(q) {
  var dead = Object.keys(S.dead); for (var i = 0; i < dead.length; i += 500) say(q, { t: 'del', ids: dead.slice(i, i + 500) });
  var buf = [], n = 0; allInk().forEach(function (s) { buf.push(s); n += s.p.length; if (n > 6000) { say(q, { t: 'ink', s: buf }); buf = []; n = 0; } }); if (buf.length) say(q, { t: 'ink', s: buf });
}
function addDoc(d) { if (S.docs.some(function (x) { return x.id === d.id; })) return; S.docs.push({ id: String(d.id), kind: d.kind, name: String(d.name || '자료').slice(0, 80), pages: +d.pages || 1, size: +d.size || 0, by: String(d.by || '').slice(0, 12), mime: /^audio\/[\w.+-]{1,20}$/.test(d.mime) ? d.mime : '' }); buildList(); if (S.v.doc === d.id && S.cur !== d.id) applyView(); }
/* 파일 하나는 한 사람에게서만 받는다. 둘이 같이 보내면 섞여서 깨진다(12/27 셋째 사람이 들어올 때 발견) */
var usable = function (p) { return p.d && p.d.readyState === 'open' && (p.live || !p.was); };
function askFile(q, d) {
  if (d.kind !== 'blank' && !S.files[d.id] && viaPass(d.id)) { if (S.cur === d.id || S.au.id === d.id) slow(d); return; }
  if (d.kind === 'blank' || S.files[d.id] || !usable(q) || !(q.have && q.have[d.id]) || Object.values(S.peers).some(function (p) { return usable(p) && p.want && p.want[d.id]; })) return;
  q.want = q.want || {}; q.want[d.id] = 1; say(q, { t: 'want', id: d.id, from: S.part[d.id] ? S.part[d.id].got : 0 });
}
function askAll() { S.docs.forEach(function (d) { if (!S.files[d.id]) Object.values(S.peers).forEach(function (q) { askFile(q, d); }); }); }
function onMsg(q, m) {
  if (m.t === 'nb') return onNb(q, m); if (m.t === 'hello' && m.nb) onNb(q, m.nb); if (m.t !== 'st' && m.t !== 'end' && (q.stale && (LESSON.test(m.t) || m.t === 'hello') || LESSON.test(m.t) && held(q))) return; if (m.t === 'hello' && held(q)) { m.docs = m.have = []; m.view = m.au = null; }
  if (m.t === 'hello') { q.name = String(m.name || q.name).slice(0, 12); q.v2 = m.v >= 2; q.rg = {}; if (!held(q)) (Array.isArray(m.rg) ? m.rg : []).slice(0, 200).forEach(function (x) { q.rg[x] = 1; }); q.have = {}; (m.have || []).forEach(function (x) { q.have[x] = 1; }); (m.docs || []).forEach(function (d) { addDoc(d); askFile(q, d); }); if (m.view) onView(m.view); if (m.au) onAu(m.au); buildTiles(); peekNow(); }
  else if (m.t === 'au') onAu(m);
  else if (m.t === 'have') { (q.have = q.have || {})[m.id] = 1; askAll(); paintAu(); peekNow(); }
  else if (m.t === 'rg') { (q.rg = q.rg || {})[m.id] = 1; peekNow(); }
  else if (m.t === 'rq') onRq(q, m);
  else if (m.t === 'tq') onTq(q, m);
  else if (m.t === 'tk') onTk(m);
  else if (m.t === 'st') { q.st = { mic: !!m.mic, cam: !!m.cam, screen: !!m.screen, pad: !!m.pad, away: !!m.away }; buildTiles(); paintShot(); }
  else if (m.t === 'doc') { var isNew = !S.docs.some(function (x) { return x.id === m.d.id; }); addDoc(m.d); if (!m.nf) (q.have = q.have || {})[m.d.id] = 1; askFile(q, m.d); peekNow(); if (isNew && m.d.by && TEACHER) arrived(m.d); }
  else if (m.t === 'rm' && q.role === 't') dropDoc(String(m.id));
  else if (m.t === 'want') { if (S.files[m.id]) { q.out.push({ id: m.id, from: Math.max(0, +m.from || 0) }); pump(q); } }
  else if (m.t === 'ak') onAck(q, m);
  else if (m.t === 'got') { q.prog = q.prog || {}; q.prog[m.id] = +m.p || 0; buildList(); }
  else if (m.t === 'view') onView(m);
  else if (m.t === 'ink') m.s.forEach(putInk), paintInk();
  else if (m.t === 'pt') { var s = findInk(m.k, m.id); if (s) { s.p = s.p.concat(m.p); touch(m.k); paintInk(); } }
  else if (m.t === 'del') { m.ids.forEach(killInk); paintInk(); }
  else if (m.t === 'chat') { addChat(q.name, m.x, false); }
  else if (m.t === 'end' && q.role === 't') Promise.race([noteFlush(), new Promise(function (r) { setTimeout(r, NOTE ? 8000 : 250, false); })]).then(function (ok) { S.noteOk = ok; finish('선생님이 수업을 끝냈어요'); });
}
/* 보는 쪽 먼저(12/28 원장님): 책을 128KB 조각으로 나눠, 지금 보는 쪽에 필요한 조각부터 달라고 한다.
   선생님은 자료실에서, 학생은 선생님께 받는다. 책 전체는 예전처럼 뒤에서 이어 받고, 다 오면 조각은 버린다.
   옛 화면을 켜 둔 사람(v 없음)과는 예전 방식 그대로 주고받는다. */
var BLK = 131072, RG = {}, PASS = {};
var pkey = function () { return S.cur + ':' + S.page + ':' + span(); };
var libId = function (id) { return id.slice(1).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5'); };
var giver = function (id) { return Object.values(S.peers).find(function (q) { return q.v2 && usable(q) && ((q.have && q.have[id]) || (q.rg && q.rg[id])); }); };
var canLib = function (id) { return noteOn() && /^L[0-9a-f]{32}$/.test(id) && !(RG[id] && RG[id].no); };
var canPeek = function (d) { return !!d && d.kind === 'pdf' && !S.files[d.id] && d.size > 0 && (canLib(d.id) || !!giver(d.id)); };
/* 표(PASS): 자료실에서 그 책만 세 시간 꺼낼 수 있는 한 줄. 선생님이 만들어 데이터 채널로 준다 */
var viaPass = function (id) { return /^L[0-9a-f]{32}$/.test(id) && !canLib(id) && !(PASS[id] && PASS[id].no) && !!(PASS[id] && PASS[id].k || passer(id)); };
var passer = function (id) { return Object.values(S.peers).find(function (q) { return q.v2 && usable(q) && q.rg && q.rg[id]; }); };
function passOf(id) { // 표가 없거나 다 됐으면 달라고 한다. 4초 안에 안 오면 예전 길로
  var K = PASS[id] = PASS[id] || {}; if (K.k && Date.now() < K.e) return Promise.resolve(K.k); if (K.p) return K.p; var q = passer(id); if (!q) return Promise.reject(new Error('pass'));
  K.k = null; say(q, { t: 'tq', id: id });
  return K.p = new Promise(function (ok, no) { K.ok = ok; setTimeout(function () { no(new Error('pass')); }, 4000); }).finally(function () { K.p = K.ok = null; });
}
var made = {};
async function onTq(q, m) {
  var id = String(m.id); if (held(q) || !canLib(id) || !S.docs.some(function (d) { return d.id === id; })) return;
  try { var k = await myPass(id), R = RG[id]; if (!held(q)) say(q, { t: 'tk', id: id, k: k, b: R ? Object.keys(R.b).slice(0, 240).map(Number) : [] }); } catch (e) {} // 내가 첫 쪽을 여는 데 쓴 조각도 알려 줘서 한 번에 받게
}
function myPass(id) { // 꺼낼 수 있는 사람이 표를 만든다(한 번 확인하고 두 시간 반 동안 다시 쓴다)
  var M = made[id]; if (M && Date.now() < M.e) return M.p; M = made[id] = { e: Date.now() + 2.5 * 36e5 };
  return M.p = libCall('/pass?id=' + libId(id)).then(function (r) { return r.json(); }).then(function (j) { if (!j.k) throw new Error('pass'); return j.k; }).catch(function (e) { if (made[id] === M) M.e = Date.now() + 60000; throw e; });
}
function onTk(m) { var K = PASS[m.id]; if (!K || !K.ok || !/^[\w-]{20,600}\.[0-9a-f]{64}$/.test(m.k)) return; K.k = m.k; K.e = Date.now() + 2.4 * 36e5; K.ok(m.k); var d = S.docs.find(function (x) { return x.id === m.id; }); if (Array.isArray(m.b) && S.cur === m.id && canPeek(d)) { var R = peekOf(d.id, d.size); m.b.slice(0, 240).forEach(function (n) { if (!R.b[n] && !R.w[n]) blk(d.id, n).catch(function () {}); }); } }
async function rangeOf(id, a, e) {
  var g = { Range: 'bytes=' + a + '-' + (e - 1) }, r; if (canLib(id)) { var k = await myPass(id).catch(function () { return null; }); if (k) { g['X-Pass'] = k; r = await fetch(LIB + '/book', { headers: g }); } else r = await libCall('/file?id=' + libId(id), { headers: g }); } else { g['X-Pass'] = await passOf(id); r = await fetch(LIB + '/book', { headers: g }); }
  if (r.status !== 206) { if (r.body) r.body.cancel(); throw new Error(r.status >= 500 ? 'net' : 'range'); } var x = await r.arrayBuffer(); if (x.byteLength !== e - a) throw new Error('range'); return x;
}
var slowing = {};
async function slow(d) { // 책 전체를 뒤에서 조금씩. 목소리가 먼저라 받은 시간만큼 쉰다(음원은 바로 틀어야 하니 안 쉰다)
  var id = d.id; if (slowing[id]) return; slowing[id] = 1; var bad = 0, aud = d.kind === 'aud', wait = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var on = function () { return !S.files[id] && viaPass(id) && (S.cur === id || S.au.id === id) && S.docs.some(function (x) { return x.id === id; }); };
  try {
    if (d.kind === 'pdf') await wait(3000); var p = S.part[id]; if (!p || p.size !== d.size) p = S.part[id] = { size: d.size, got: 0, blobs: [], tail: [], n: 0 }; p.src = 'lib';
    while (on() && p.got < p.size) { var t = Date.now(), at = p.got; if (RG[id] && Object.keys(RG[id].w).length) { await wait(200); continue; }
      try { var x = await rangeOf(id, at, Math.min(at + 4194304, p.size)); if (S.part[id] !== p || p.got !== at) return; p.blobs.push(new Blob(p.tail.concat([x]))); p.tail = []; p.n = 0; p.got += x.byteLength; bad = 0; var c = Math.floor(p.got / p.size * 100); if (c !== p.pct) { p.pct = c; paintAu(); var e = $('#ld'); if (e && S.cur === id) e.textContent = '자료 받는 중 ' + c + '%'; } gotTo(id); }
      catch (err) { if (/range|pass/.test(err.message) || ++bad > 4) { (PASS[id] = PASS[id] || {}).no = true; return; } await wait(1500); }
      if (!aud && d.kind === 'pdf') await wait(Math.min(3000, Date.now() - t));
    }
    if (p.got === p.size && S.part[id] === p && !S.files[id]) { S.files[id] = new Blob(p.blobs.concat(p.tail), { type: d.mime || '' }); delete S.part[id]; whole(id); cast({ t: 'have', id: id }); if (S.cur === id && !$('#paper')) openPage(); if (S.au.id === id) auApply(); paintAu(); }
  } finally { delete slowing[id]; }
}
function peekOf(id, size) {
  if (RG[id]) return RG[id]; var R = RG[id] = { size: size, b: {}, w: {}, ask: {}, busy: 0, no: false }, N = Math.ceil(size / BLK), l = [0, 1]; for (var i = Math.max(2, N - 4); i < N; i++) l.push(i);
  l.forEach(function (n) { if (n < N) blk(id, n).catch(function () {}); }); return R; // 책은 늘 앞과 맨 끝부터 읽으니 한 번에 받아 둔다
}
var aheadT; function ahead(d) { // 받는 중인 책은 다음 두 쪽을 미리 받아 둔다
  clearTimeout(aheadT); if (S.files[d.id]) return; var a = S.page + span(); aheadT = setTimeout(async function () { try { for (var n = a; n < a + 2 && n <= d.pages; n++) { if (S.cur !== d.id || S.files[d.id]) return; await (await (await pdfOf(d.id)).getPage(n)).getOperatorList(); } } catch (e) {} }, 300);
}
function blk(id, n) {
  var f = S.files[id], R = RG[id], p = S.part[id], a = n * BLK, size = f ? f.size : R ? R.size : 0, e = Math.min(a + BLK, size), u8 = function (x) { return new Uint8Array(x); };
  if (!(n >= 0 && a < size)) return Promise.reject(new Error('blk'));
  if (f) return f.slice(a, e).arrayBuffer().then(u8); if (R.b[n]) return Promise.resolve(R.b[n]);
  if (p && p.size === size && p.got >= e) return new Blob(p.blobs.concat(p.tail)).slice(a, e).arrayBuffer().then(u8);
  return new Promise(function (ok) { (R.w[n] = R.w[n] || []).push(ok); clearTimeout(R.t); R.t = setTimeout(function () { askBlk(id); }, 0); });
}
function setBlk(id, n, x) { var R = RG[id]; if (!R) return; if (!S.files[id]) R.b[n] = x; var w = R.w[n] || []; delete R.w[n]; delete R.ask[n]; w.forEach(function (f) { f(x); }); }
function askBlk(id) { // 아직 안 달라고 한 조각을 달라고 한다. 준다던 사람이 끊겼거나 9초 동안 아무것도 안 오면 다시
  var R = RG[id]; if (!R || S.files[id]) return whole(id); var now = Date.now(), q = giver(id), lib = canLib(id) || viaPass(id);
  var need = Object.keys(R.w).map(Number).sort(function (a, b) { return a - b; }).filter(function (n) { var k = R.ask[n]; return !k || (k.q ? k.q !== q || k.dc !== q.f || now - Math.max(k.at, q.rgAt || 0) > 9000 : now - k.at > 20000); }); if (!need.length) return;
  if (lib) { while (need.length && R.busy < 6) { var g = [need.shift()]; while (need.length && need[0] === g[g.length - 1] + 1 && g.length < 16) g.push(need.shift()); libPart(id, g); } return; }
  if (!q) return; need = need.slice(0, 64); need.forEach(function (n) { R.ask[n] = { q: q, dc: q.f, at: now }; }); say(q, { t: 'rq', id: id, b: need });
}
async function libPart(id, g) {
  var R = RG[id], a = g[0] * BLK, e = Math.min((g[g.length - 1] + 1) * BLK, R.size); R.busy++; g.forEach(function (n) { R.ask[n] = { at: Date.now() }; });
  try {
    var x = new Uint8Array(await rangeOf(id, a, e)); g.forEach(function (n, i) { setBlk(id, n, x.slice(i * BLK, (i + 1) * BLK)); }); R.bad = 0;
  } catch (err) { g.forEach(function (n) { delete R.ask[n]; }); if (!canLib(id)) { if (/range|pass/.test(err.message) || (R.bad = (R.bad || 0) + 1) > 2) (PASS[id] = PASS[id] || {}).no = true; } else if (/range|열 수 없는|찾지 못/.test(err.message) || (R.bad = (R.bad || 0) + 1) > 2) { R.no = true; if (R.fail) R.fail(err); } }
  R.busy--; if (RG[id] === R && !R.no) setTimeout(function () { askBlk(id); }, R.bad ? 700 : 0);
}
function whole(id) { var R = RG[id]; if (!R || !S.files[id]) return; R.b = {}; Object.keys(R.w).forEach(function (n) { blk(id, +n).then(function (x) { setBlk(id, n, x); }); }); }
function gotTo(id) { var R = RG[id], p = S.part[id]; if (R && p) Object.keys(R.w).forEach(function (n) { if (p.got >= Math.min((+n + 1) * BLK, p.size)) blk(id, +n).then(function (x) { setBlk(id, n, x); }); }); }
function onRq(q, m) { // 학생이 달라는 조각. 나도 아직 없으면 자료실에서 먼저 받아 준다
  var id = String(m.id), d = S.docs.find(function (x) { return x.id === id; }); if (!d || !Array.isArray(m.b) || !S.files[id] && !canPeek(d) || held(q)) return; if (!S.files[id]) peekOf(id, d.size); var dc = q.f;
  m.b.slice(0, 64).forEach(function (n) { blk(id, Math.floor(+n)).then(function (x) { if (q.f === dc) { q.rq.push({ id: id, n: Math.floor(+n), x: x }); pump(q); } }, function () {}); });
}
/* 큰 교재도 되게: 파일을 통째로 메모리에 올리지 않고 조금씩 읽어 보내고, 끊기면 받은 데부터 이어 받는다 */
/* 목소리가 먼저다: 받는 쪽이 「여기까지 받았다」고 알려 주는 데 걸린 시간을 재서, 늦어지면 바로 줄여 보낸다.
   한꺼번에 밀어 넣으면 공유기에 줄이 쌓여 목소리와 연결 확인 신호까지 밀리고 끊긴다(12/27 원장님 아이패드). */
async function pump(q) {
  if (q.sending || !(q.out.length || q.rq.length) || !q.f || q.f.readyState !== 'open') return; q.sending = true; var dc = q.f;
  if (!q.pace || q.pace.dc !== dc) q.pace = { dc: dc, seg: 0, sent: 0, ack: 0, win: 65536, best: 1e9, marks: [], cut: 0 }; var P = q.pace;
  var wait = function (ms) { return new Promise(function (r) { q.wakeUp = r; setTimeout(r, ms); }); };
  var open = function (h) { h.g = ++P.seg; dc.send(JSON.stringify(h)); };
  var put = async function (part, off) {
    while (P.sent - P.ack >= P.win && dc.readyState === 'open' && q.f === dc) await wait(1000);
    if (dc.readyState !== 'open' || q.f !== dc) throw 0;
    dc.send(part); P.sent += part.byteLength; P.marks.push([P.seg, off + part.byteLength, P.sent, performance.now()]);
  };
  var first = async function () { var any = false; while (q.rq.length) { var k = q.rq.shift(), a = k.n * BLK; any = true; open({ id: k.id, rg: k.n, size: k.x.length }); for (var i = 0; i < k.x.length; i += CHUNK) await put(k.x.slice(i, i + CHUNK), i); } return any; };
  try { while ((q.out.length || q.rq.length) && dc.readyState === 'open') {
    await first(); if (!q.out.length) continue;
    var w = q.out.shift(), file = S.files[w.id]; if (!file) continue; open({ id: w.id, size: file.size, from: w.from });
    for (var o = w.from; o < file.size; o += 64 * CHUNK) {
      var buf = await file.slice(o, o + 64 * CHUNK).arrayBuffer();
      for (var i = 0; i < buf.byteLength; i += CHUNK) {
        if (await first()) open({ id: w.id, size: file.size, from: o + i });
        await put(buf.slice(i, i + CHUNK), o + i);
      }
    }
  } } catch (e) {} if (q.f === dc) q.sending = false;
}
function onAck(q, m) {
  var P = q.pace; if (!P) return; var g = m.g || P.seg, now = performance.now(), t = 0, k;
  while ((k = P.marks[0]) && (k[0] < g || k[0] === g && k[1] <= m.n)) { t = k[3]; P.ack = k[2]; P.marks.shift(); }
  if (t) { var d = now - t; P.best = Math.min(P.best, d); P.last = d;
    if (d > P.best + 90) { if (now - P.cut > d) { P.win = Math.max(4 * CHUNK, P.win * (d > P.best + 300 ? .5 : .8)); P.cut = now; } } else P.win = Math.min(3145728, P.win + CHUNK); }
  if (q.wakeUp) q.wakeUp();
}
function onFile(q, data) {
  if (typeof data === 'string') { var h = JSON.parse(data), old = S.part[h.id], from = Math.max(0, +h.from || 0); q.rx = null;
    if (h.rg >= 0) { if (h.size > 0 && h.size <= BLK) q.rx = { id: h.id, rg: h.rg, n: 0, ak: 0, size: h.size, g: h.g, a: [] }; return; }
    if (!(h.size > 0 && h.size <= MAX_FILE)) return;
    q.rx = { id: h.id, n: from, ak: from, size: h.size, g: h.g }; if (S.files[h.id]) return;
    if (!old || old.size !== h.size) { if (from) { if (q.want) delete q.want[h.id]; return; } old = S.part[h.id] = { size: h.size, got: 0, blobs: [], tail: [], n: 0 }; }
    old.src = q; return; }
  var x = q.rx; if (!x) return; var id = x.id, at = x.n, r = S.part[id]; x.n += data.byteLength;
  if (x.n - x.ak >= 2 * CHUNK || x.n >= x.size) { x.ak = x.n; say(q, { t: 'ak', id: id, n: x.n, g: x.g }); } // 버리는 것도 받았다고 알려야 보내는 쪽이 멈추지 않는다
  if (x.a) { q.rgAt = Date.now(); x.a.push(new Uint8Array(data)); if (x.n >= x.size) { var u = new Uint8Array(x.n), z = 0; x.a.forEach(function (c) { u.set(c, z); z += c.length; }); q.rx = null; if (RG[id] && x.n === Math.min(BLK, RG[id].size - x.rg * BLK)) setBlk(id, x.rg, u); } return; }
  if (!r || r.src !== q || at > r.got || x.n <= r.got || x.n > r.size) return; if (at < r.got) data = data.slice(r.got - at);
  r.tail.push(data); r.n += data.byteLength; r.got += data.byteLength; if (r.n >= 4194304) { r.blobs.push(new Blob(r.tail)); r.tail = []; r.n = 0; } gotTo(id);
  var pct = Math.floor(r.got / r.size * 100); if (pct !== r.pct) { r.pct = pct; if (S.cur === id) { var e = $('#ld'); if (e) e.textContent = '자료 받는 중 ' + pct + '%'; } if (S.au.id === id) paintAu(); if (pct % 5 === 0) say(q, { t: 'got', id: id, p: pct }); }
  if (r.got === r.size) { S.files[id] = new Blob(r.blobs.concat(r.tail)); delete S.part[id]; if (q.want) delete q.want[id]; q.rx = null; whole(id); cast({ t: 'have', id: id }); if (S.cur === id && !$('#paper')) openPage(); if (S.au.id === id) auApply(); }
}

/* ───────── 수업 노트(12/28 원장님) ─────────
   학생마다 책, 보던 쪽, 필기를 저절로 저장하고 다음 수업에 그대로 연다. 선생님 기기만 서버와 주고받고 학생은 선생님께 받는다.
   남는 것: 자료실에서 꺼낸 것(아이디 L…)과 칠판. S.nb = 지금 방이 어느 노트를 보는지(n 이 큰 쪽을 따른다).
   아직 노트가 안 정해진 학생(held)에게는 앞 학생의 책과 필기를 보내지 않는다. */
var NOTE = null, noteP = Promise.resolve(), noteBusy = false, noteAt = 0, noteMsg = '', bad = {}, getting = {}, GUEST = null, fails = 0; // GUEST: 서버가 안 될 때 저장 없이 수업하는 학생들
var noteOn = function () { return !!(TEACHER && LOBBY); }, stay = function (d) { return d.kind === 'blank' || /^L[0-9a-f]{32}$/.test(d.id); };
var held = function (q) { if (!LOBBY || !q.sid) return false; var ok = TEACHER ? (NOTE ? NOTE.students : GUEST) || [] : S.nb.id ? S.nb.ok : null; return !!ok && ok.indexOf(q.sid) < 0; }; // 학생끼리도 노트에 없는 학생에게는 안 보낸다
function touch(k) { if (NOTE) NOTE.dirty[k] = 1; }
function noteSay(t) { noteMsg = t; var e = $('#nbS'); if (e) e.textContent = t; }
var nbMsg = function () { return { t: 'nb', n: S.nb.n, id: S.nb.id, ok: S.nb.ok || [] }; };
function clearRoom() { // 다른 학생 노트로 바뀔 때 모두의 화면에서 치운다
  S.docs = []; S.strokes = {}; S.dead = {}; S.at = {}; S.cur = null; S.page = 1; S.zoom = 1; S.v = { n: S.v.n }; S.part = {}; RG = {}; PASS = {}; pdfs = {}; if (S.au.id) { auEl.pause(); S.au = { id: null, play: false, t: 0, r: 1, n: S.au.n, by: '', at: 0 }; paintAu(); }
  Object.keys(S.files).forEach(function (id) { if (id[0] !== 'L') { delete S.files[id]; delete pdfs[id]; } }); if (S.tool) { S.tool = null; paintTools(); } openPage();
}
function onNb(q, m) {
  var n = +m.n || 0, id = m.id ? String(m.id) : null; if (!id) { q.stale = false; return; }
  if (id === S.nb.id) { q.stale = false; S.nb.n = Math.max(S.nb.n, n); return; }
  if (n > S.nb.n) { if (S.nb.id) clearRoom(); S.nb = { n: n, id: id, ok: (Array.isArray(m.ok) ? m.ok : []).slice(0, 4).map(String) }; q.stale = false;
    Object.values(S.peers).forEach(function (p) { if (held(p)) p.held = true; else if (p !== q && p.held) share(p); else { p.held = false; hello(p); } }); } else q.stale = true;
}
/* 앞 학생이 아직 있는데 다음 학생이 일찍 들어오는 일이 있다 → 섞지 않고 선생님께 묻는다. 앞 학생이 나가면 저절로 바뀐다 */
var askKey = '', askAt = 0;
function noteSync() { // 들어와 있는 학생에 맞는 노트를 연다. 한 번에 하나씩만
  if (!noteOn() || noteBusy || !S.joined) return; var all = Object.values(S.peers).filter(function (q) { return q.sid; }), wait = all.filter(function (q) { return held(q) && q.inRoom && q.live; }); all.forEach(share);
  if (!wait.length) return askNote(null); if (Date.now() < noteAt) return;
  var now = all.filter(function (q) { return !held(q) && (q.inRoom || q.was); }), ids = wait.map(function (q) { return q.sid; }).filter(function (x, i, a) { return a.indexOf(x) === i; });
  if (now.length || ids.length > 1) return askNote(wait.filter(function (q, i) { return ids.indexOf(q.sid) >= 0 && wait.findIndex(function (y) { return y.sid === q.sid; }) === i; }), now.map(function (q) { return q.sid; }).concat(ids));
  askNote(null); pickNote(ids);
}
function askNote(l, both) {
  var e = $('#who'); if (!e) return; if (!l) { e.hidden = true; askKey = ''; return; } var k = both.join(); if (k === askKey && (!e.hidden || Date.now() < askAt)) return; askKey = k;
  e.innerHTML = '<span></span>' + l.map(function () { return '<button></button>'; }).join('') + '<button>같이 수업하기</button><button aria-label="나중에">' + ic('close') + '</button>'; $('span', e).textContent = l.map(function (q) { return q.name; }).join(', ') + ' 학생이 들어왔어요. 누구 책을 볼까요?'; e.hidden = false;
  var b = e.querySelectorAll('button'); l.forEach(function (q, i) { b[i].textContent = q.name + ' 학생'; b[i].onclick = function () { e.hidden = true; askAt = Date.now() + 180000; pickNote([q.sid]); }; });
  b[l.length].onclick = function () { e.hidden = true; pickNote(both.filter(function (x, i) { return both.indexOf(x) === i; }).slice(0, 4)); }; b[l.length + 1].onclick = function () { e.hidden = true; askAt = Date.now() + 180000; };
}
function pickNote(ids) {
  if (noteBusy) return; noteBusy = true;
  openNote(ids).then(function () { noteBusy = false; Object.values(S.peers).forEach(function (q) { if (q.sid && held(q)) q.held = true; share(q); }); }, function (e) { console.warn('note', e); noteBusy = false; noteAt = Math.max(noteAt, Date.now() + 4000); if (++fails > 1 && !GUEST) guest(ids); });
}
function guest(ids) { // 서버가 안 돼도 수업은 되게. 저장만 안 되고, 1분마다 다시 해 본다
  if (NOTE || S.nb.id && !ids.every(function (x) { return S.nb.ok.indexOf(x) >= 0; })) clearRoom(); NOTE = null; GUEST = ids; S.nb = { n: Math.max(Date.now(), S.nb.n + 1), id: 'x' + rid(), ok: ids }; cast(nbMsg());
  Object.values(S.peers).forEach(function (q) { if (q.sid && held(q)) q.held = true; share(q); }); toast('지난 책과 필기를 불러오지 못했어요. 수업은 그대로 할 수 있어요', 7000);
  var t = setInterval(function () { if (GUEST !== ids || !S.joined) return clearInterval(t); if (!noteBusy) pickNote(ids); }, 20000); buildList();
}
function share(q) { if (!q.held || held(q)) return; q.held = false; hello(q); }
async function openNote(ids) {
  if (NOTE && !await noteFlush()) throw new Error('save');
  var r = await account().rpc('class_note_open', { p_students: ids }); if (r.error) throw r.error; var x = r.data, old = NOTE;
  if (!x) { noteAt = Date.now() + 60000; throw new Error('no'); }
  var st = x.state || {}, same = S.nb.id === x.id, keep = !old ? !S.nb.id || same || !!GUEST && GUEST.every(function (s) { return x.students.indexOf(s) >= 0; }) : old.fresh && old.students.every(function (s) { return x.students.indexOf(s) >= 0; });
  if (!same) { if (!keep) clearRoom(); S.nb = { n: Math.max(Date.now(), S.nb.n + 1), id: x.id, ok: x.students }; }
  S.nb.ok = x.students; GUEST = null; fails = 0; S.at = Object.assign({}, st.at, S.at); NOTE = { id: x.id, students: x.students, names: x.names, fresh: !(st.docs || []).length && !x.pages.length, saved: {}, loaded: {}, dirty: {}, state: JSON.stringify(st) };
  x.pages.forEach(function (k) { NOTE.saved[k] = 1; }); Object.keys(S.strokes).forEach(function (k) { if (S.strokes[k].length) touch(k); });
  if (!same) cast(nbMsg()); Object.values(S.peers).forEach(function (q) { if (q.sid && held(q)) q.held = true; }); (st.docs || []).forEach(function (d) { if (S.docs.some(function (y) { return y.id === d.id; })) return; addDoc(d); cast({ t: 'doc', d: d, nf: S.files[d.id] ? 0 : 1 }); if (d.kind !== 'blank' && canLib(d.id)) cast({ t: 'rg', id: d.id }); });
  noteSay('저장됨'); if (!S.cur && st.cur && S.docs.some(function (d) { return d.id === st.cur; })) { S.zoom = Math.max(.6, Math.min(2.6, +st.zoom || 1)); go(st.cur, +st.page || 1); toast(x.names + ' 학생이 지난번에 보던 곳을 열었어요', 5000); } else { buildList(); openPage(); }
}
/* 필기는 [아이디, 색, 형광펜, 굵기, 자리]. 자리는 앞 점과의 차이만 적고 촘촘한 점은 솎아 줄인다 */
function packInk(l) { return JSON.stringify(l.map(function (s) { var p = s.p, o = [p[0], p[1]], x = p[0], y = p[1]; for (var i = 2; i < p.length; i += 2) if (i + 2 >= p.length || Math.abs(p[i] - x) + Math.abs(p[i + 1] - y) >= 20) { o.push(p[i] - x, p[i + 1] - y); x = p[i]; y = p[i + 1]; } return [s.id, s.c, s.h, s.w, o.join(' ')]; })); }
function openInk(k, t) { return JSON.parse(t).map(function (a) { var p = a[4].split(' ').map(Number); for (var i = 2; i < p.length; i++) p[i] += p[i - 2]; return { id: a[0], k: k, by: '', c: a[1], h: a[2], w: a[3], p: p }; }); }
async function needInk(k) { // 그 쪽을 열 때만 지난 필기를 가져온다
  var N = NOTE; if (!N || !N.saved[k] || N.loaded[k] === 1) return; if (N.loaded[k]) return N.loaded[k];
  return N.loaded[k] = (async function () {
    var i = k.lastIndexOf(':'), r = await account().rpc('class_note_page', { p_note: N.id, p_doc: k.slice(0, i), p_page: +k.slice(i + 1) }); if (r.error) { N.loaded[k] = 0; throw r.error; } if (N !== NOTE || !N.saved[k]) return;
    var was = N.dirty[k], l = r.data ? openInk(k, r.data).filter(function (s) { return !S.dead[s.id] && !findInk(k, s.id); }) : []; l.forEach(putInk); N.loaded[k] = 1; if (!was) delete N.dirty[k];
    for (var a = 0; a < l.length; a += 60) cast({ t: 'ink', s: l.slice(a, a + 60) }); paintInk();
  })();
}
function noteFlush() { return noteP = noteP.then(async function () { // 바뀐 쪽만 저장. 잘되면 true
  var N = NOTE; if (!N) return true; var ks = Object.keys(N.dirty).filter(function (k) { var id = k.slice(0, k.lastIndexOf(':')); return S.docs.some(function (d) { return d.id === id && stay(d); }); });
  var c = S.docs.find(function (d) { return d.id === S.cur; }), st = JSON.stringify({ docs: S.docs.filter(stay).map(meta), cur: c && stay(c) ? c.id : JSON.parse(N.state).cur || null, page: c && stay(c) ? S.page : JSON.parse(N.state).page || 1, zoom: S.zoom, at: S.at });
  if (!ks.length && st === N.state) { N.dirty = {}; return true; }
  try {
    for (var k of ks) await needInk(k); if (N !== NOTE) return true; N.dirty = {};
    var pages = ks.map(function (k) { var i = k.lastIndexOf(':'), l = S.strokes[k] || []; return { doc: k.slice(0, i), page: +k.slice(i + 1), ink: l.length ? packInk(l) : '' }; });
    var r = await account().rpc('class_note_save', { p_note: N.id, p_state: JSON.parse(st), p_pages: pages }); if (r.error || r.data !== true) throw r.error || new Error('save');
    N.state = st; ks.forEach(function (k) { N.saved[k] = N.loaded[k] = 1; }); noteSay('저장됨'); return true;
  } catch (e) { console.warn('note save', e); ks.forEach(function (k) { N.dirty[k] = 1; }); noteSay('저장하지 못했어요. 다시 해 보는 중이에요'); return false; }
}); }
function dropDoc(id) { // 책을 목록에서 빼고 그 책 필기도 지운다
  delete RG[id]; delete PASS[id]; if (!S.files[id]) delete pdfs[id];
  S.docs = S.docs.filter(function (d) { return d.id !== id; }); Object.keys(S.strokes).forEach(function (k) { if (k.slice(0, k.lastIndexOf(':')) === id) { S.strokes[k].forEach(function (s) { S.dead[s.id] = 1; }); delete S.strokes[k]; } });
  if (S.au.id === id) { auEl.pause(); S.au = Object.assign({}, S.au, { id: null, play: false }); paintAu(); } if (S.cur === id) { S.cur = null; if (S.tool) { S.tool = null; paintTools(); } openPage(); } else buildList();
}
async function removeDoc(d) {
  var N = NOTE; if (N && stay(d)) { var ok = await (noteP = noteP.then(async function () { var r = await account().rpc('class_note_drop', { p_note: N.id, p_doc: d.id }); return !r.error && r.data === true; }).catch(function () { return false; })); if (!ok) return toast('지우지 못했어요. 인터넷을 확인하고 다시 눌러 주세요');
    [N.saved, N.loaded, N.dirty].forEach(function (o) { Object.keys(o).forEach(function (k) { if (k.slice(0, k.lastIndexOf(':')) === d.id) delete o[k]; }); }); }
  dropDoc(d.id); cast({ t: 'rm', id: d.id }); delete L0.got[d.id]; toast('지웠어요'); noteFlush();
}
async function ensure(d) { // 지난 책은 자료실에서 저절로 다시 꺼낸다
  if (!noteOn() || !d || d.id[0] !== 'L' || S.files[d.id] || getting[d.id] || bad[d.id] > Date.now()) return; getting[d.id] = 1; var u = libId(d.id), tell = function (t) { var e = $('#ld'); if (e && S.cur === d.id) e.textContent = t; };
  try { if (canPeek(d)) await new Promise(function (r) { setTimeout(r, 2500); }); if (S.files[d.id] || !S.docs.some(function (x) { return x.id === d.id; })) return; // 보는 쪽이 먼저 오게 잠깐 기다린다
    var f = await libBlob(u, d.size, function (p) { tell('자료실에서 꺼내는 중 ' + p + '%'); }); if (S.files[d.id]) return; S.files[d.id] = new Blob(f, { type: d.mime || '' }); delete S.part[d.id]; whole(d.id); cast({ t: 'have', id: d.id }); if (S.cur === d.id && !$('#paper')) openPage(); if (S.au.id === d.id) auApply(); }
  catch (e) { bad[d.id] = Date.now() + 15000; tell(/열 수 없는|찾지 못/.test(e.message) ? '이 책이 자료실에 없어요. 자료실에 다시 넣고 꺼내 주세요' : e.message); }
  finally { delete getting[d.id]; }
}

/* ───────── 교재 ───────── */
var pdfP, pdfs = {}, drawNo = 0, ratio = 0.75;
function pdfLib() { return pdfP || (pdfP = import(PDFJS + 'pdf.min.mjs').then(function (m) { m.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.js?v=4.10.38a', location.href.split('#')[0]).href; return m; }, function (e) { pdfP = null; throw e; })); }
async function pdfOf(id) { // 보는 쪽만 읽는다(500MB 교재도 태블릿이 버티게)
  if (!pdfs[id]) { var L = await pdfLib(), size = S.files[id] ? S.files[id].size : RG[id].size, t = new L.PDFDataRangeTransport(size, null);
    t.requestDataRange = function (a, b) { // 다 받은 책은 파일에서, 받는 중인 책은 조각으로
      var f = S.files[id]; if (f) return f.slice(a, b).arrayBuffer().then(function (x) { t.onDataRange(a, new Uint8Array(x)); });
      var n0 = Math.floor(a / BLK), l = []; for (var n = n0; n * BLK < b; n++) l.push(blk(id, n));
      Promise.all(l).then(function (p) { var o = new Uint8Array(b - a); p.forEach(function (x, i) { var at = (n0 + i) * BLK - a, c = x.subarray(Math.max(0, -at), Math.min(x.length, b - a - at)); o.set(c, Math.max(0, at)); }); t.onDataRange(a, o); }, function () {}); };
    pdfs[id] = L.getDocument({ range: t, rangeChunkSize: BLK, disableAutoFetch: true, disableStream: true, cMapUrl: PDFJS.replace('legacy/build/', 'cmaps/'), cMapPacked: true, standardFontDataUrl: PDFJS.replace('legacy/build/', 'standard_fonts/') }).promise; pdfs[id].catch(function () { delete pdfs[id]; }); }
  return pdfs[id];
}
/* 학생이 숙제를 올리면 선생님께 알리고, 「열기」를 누를 때만 화면을 바꾼다(설명하던 교재가 갑자기 바뀌지 않게) */
var arr = [], arrT, hideT;
function arrived(d) {
  arr.push(d); clearTimeout(arrT); arrT = setTimeout(function () {
    arr = arr.filter(function (x) { return x.id !== S.cur; }); var f = arr[0], n = arr.length, e = $('#newdoc'); arr = []; if (!e || !f) return;
    e.innerHTML = '<span></span><button>열기</button><button aria-label="닫기">' + ic('close') + '</button>'; $('span', e).textContent = f.by + ' 학생이 ' + (n > 1 ? '자료 ' + n + '개를' : '「' + f.name + '」 자료를') + ' 올렸어요'; e.hidden = false; clearTimeout(hideT); hideT = setTimeout(function () { e.hidden = true; }, 15000);
    var b = e.querySelectorAll('button'); b[0].onclick = function () { e.hidden = true; go(f.id, 1); }; b[1].onclick = function () { e.hidden = true; };
  }, 1200);
}
/* ───────── 자료실(12/27 원장님) ─────────
   한 번 넣어 두고 수업마다 꺼내 쓴다. 선생님만 열 수 있고, 꺼낸 자료만 「올리기」와 똑같이 학생에게 간다.
   함께 쓰는 자료는 원장·부원장·실장이 넣고, 내 자료는 본인만 본다. 권한은 서버 class_lib_* 가 정한다. */
var LIB = 'https://wanto-class-lib.perfecttoeic99.workers.dev', L0 = { d: null, tab: 'shared', kind: 'book', edit: false, folder: '', q: '', got: {}, busy: '' };
async function libCall(path, o) {
  var s = (await account().auth.getSession()).data.session; if (!s) throw new Error('다시 로그인해 주세요');
  o = o || {}; o.headers = Object.assign({ Authorization: 'Bearer ' + s.access_token }, o.headers); var r; try { r = await fetch(LIB + path, o); } catch (e) { throw new Error('인터넷을 확인하고 다시 눌러 주세요'); }
  if (!r.ok) { var j = await r.json().catch(function () { return {}; }); throw new Error(j.error || '잠시 뒤 다시 해 주세요'); } return r;
}
var mb = function (n) { return n >= 1e9 ? (n / 1e9).toFixed(1) + 'GB' : n >= 1e6 ? Math.round(n / 1e6) + 'MB' : Math.max(1, Math.round(n / 1e3)) + 'KB'; };
var mimeOf = function (f) { return /\.pdf$/i.test(f.name) || /pdf$/i.test(f.type) ? 'application/pdf' : /^image\//.test(f.type) ? f.type : /^audio\//.test(f.type) || /\.(mp3|m4a|wav|aac)$/i.test(f.name) ? audType(f) : ''; };
async function openLib() {
  var x = $('#lib'); if (!x) { x = document.createElement('dialog'); x.id = 'lib'; x.className = 'lib'; x.setAttribute('aria-labelledby', 'libT'); x.innerHTML = '<div id="libIn"></div>'; document.body.append(x); x.onclose = function () { document.body.append($('#toast')); }; x.onclick = function (e) { if (e.target === x) x.close(); }; }
  $('#libIn').innerHTML = '<div class="lh"><h2 id="libT">자료실</h2><button id="libX">닫기</button></div><p class="lw">불러오는 중이에요</p>'; $('#libX').onclick = function () { x.close(); }; if (!x.open) x.showModal(); await loadLib();
}
async function loadLib() {
  try { if (!(await account().auth.getSession()).data.session) throw new Error('완토 아이디로 로그인하면 자료실을 쓸 수 있어요'); var r = await account().rpc('class_lib_list'); if (r.error) throw new Error('자료실을 불러오지 못했어요. 닫고 다시 눌러 주세요'); if (!r.data) throw new Error('선생님만 볼 수 있어요'); L0.d = r.data; paintLib(); }
  catch (e) { var w = $('#lib .lw'); if (w) w.textContent = e.message; else toast(e.message); }
}
function paintLib() {
  var x = $('#lib'), d = L0.d, mine = L0.tab === 'mine', aud = L0.kind === 'aud', isA = function (i) { return /^audio/.test(i.mime); }, all = d.items.filter(function (i) { return i.mine === mine && isA(i) === aud; }), can = mine || d.boss, ed = can && L0.edit;
  var fs = (d.folders || []).filter(function (f) { return f.mine === mine && f.aud === aud; }).map(function (f) { return f.name; }); if (fs.indexOf(L0.folder) < 0) L0.folder = '';
  var seg = function (k, on, l) { return '<div class="lt">' + l.map(function (t) { return '<button data-' + k + '="' + t[0] + '" aria-pressed="' + (t[0] === on) + '">' + t[1] + '</button>'; }).join('') + '</div>'; };
  $('#libIn').innerHTML = '<div class="lh"><h2 id="libT">자료실</h2>' + seg('tab', L0.tab, [['shared', '함께 쓰는 자료'], ['mine', '내 자료']]) + '<button id="libX">닫기</button></div>' +
    '<div class="ls">' + seg('kind', L0.kind, [['book', '책'], ['aud', '음원']]) + '<input type="text" id="libQ" aria-label="자료 이름 찾기" placeholder="' + (aud ? '음원' : '책') + ' 이름 찾기" value="' + esc(L0.q) + '">' + (can ? '<button class="le" id="libE" aria-pressed="' + ed + '">' + (ed ? '정리 끝내기' : '정리하기') + '</button>' : '') + '</div>' +
    '<div class="lb"><div class="lf">' + (can ? '<button class="nf" id="libN">' + ic('add') + '<span>폴더 만들기</span></button>' : '') + [''].concat(fs).map(function (f) { return '<button data-f="' + esc(f) + '" aria-pressed="' + (f === L0.folder) + '">' + ic('folder-open-outline') + '<span>' + (f ? esc(f) : '전체') + '</span><small>' + all.filter(function (i) { return !f || i.folder === f; }).length + '</small></button>'; }).join('') + '</div>' +
    '<div class="lm"><form id="libFm" hidden><input type="text" id="libF" maxlength="30" aria-label="폴더 이름" placeholder="폴더 이름 (예: ETS)"><button class="gt">저장</button><button type="button" class="dl" id="libFx">취소</button></form>' +
    (ed && L0.folder ? '<div class="fe"><b>' + esc(L0.folder) + '</b><button class="dl" id="libR">폴더 이름 바꾸기</button><button class="dl" id="libD">폴더 지우기</button></div>' : '') + '<div class="ll" id="libL"></div></div></div>' +
    '<div class="lz"><p id="libS">' + (mine ? '1GB 중 ' + mb(d.used || 0) + ' 썼어요. 나만 볼 수 있어요' : S.joined ? '꺼낸 자료만 학생 화면에 보여요' : '수업방 안에서 꺼내 쓸 수 있어요') + '</p>' +
    (can ? '<button class="ad" id="libA">' + ic('add') + '<span>' + (L0.folder ? '「' + esc(L0.folder) + '」에 ' : '') + (aud ? '음원 넣기' : '책 넣기') + '</span></button><input type="file" id="libU" accept="' + (aud ? 'audio/*,.mp3,.m4a,.wav' : 'application/pdf,image/*') + '" multiple hidden>' : '') + '</div>';
  $('#libX').onclick = function () { x.close(); };
  $('#libQ').oninput = function () { L0.q = this.value; rows(); };
  x.querySelectorAll('[data-tab]').forEach(function (b) { b.onclick = function () { L0.tab = b.dataset.tab; L0.folder = ''; L0.edit = false; paintLib(); }; });
  x.querySelectorAll('[data-kind]').forEach(function (b) { b.onclick = function () { L0.kind = b.dataset.kind; L0.folder = ''; L0.q = ''; paintLib(); }; });
  x.querySelectorAll('[data-f]').forEach(function (b) { b.onclick = function () { L0.folder = b.dataset.f; paintLib(); }; });
  var rpc = async function (fn, a, ok) { var r = await account().rpc(fn, a), bad = r.error ? '잠시 뒤 다시 해 주세요' : fn === 'class_lib_move' ? (r.data === true ? '' : '옮기지 못했어요') : r.data; toast(bad || ok); return !bad; };
  var form = function (old) { var m = $('#libFm'), f = $('#libF'); m.hidden = false; f.value = old || ''; f.focus(); $('#libFx').onclick = function () { m.hidden = true; }; m.onsubmit = async function (e) { e.preventDefault(); var n = f.value.trim(); if (!n) return toast('폴더 이름을 적어 주세요'); if (await rpc('class_lib_folder', { p_shared: !mine, p_aud: aud, p_old: old || null, p_new: n }, old ? '이름을 바꿨어요' : '폴더를 만들었어요')) { L0.folder = n; await loadLib(); } }; };
  if (can) {
    $('#libN').onclick = function () { form(''); }; $('#libE').onclick = function () { L0.edit = !L0.edit; paintLib(); };
    if ($('#libR')) { $('#libR').onclick = function () { form(L0.folder); }; $('#libD').onclick = async function () { if (await rpc('class_lib_folder', { p_shared: !mine, p_aud: aud, p_old: L0.folder, p_new: null }, '폴더를 지웠어요')) await loadLib(); }; }
    $('#libA').onclick = function () { if (L0.busy) return toast('지금 넣는 중이에요. 끝나면 다시 눌러 주세요'); $('#libU').click(); };
    $('#libU').onchange = function () { putLib(Array.from(this.files).filter(function (f) { var ok = /^audio/.test(mimeOf(f)) === aud; if (!ok) toast(aud ? '여기는 음원만 넣어요. 책은 「책」 칸에 넣어 주세요' : '여기는 책과 사진만 넣어요. 음원은 「음원」 칸에 넣어 주세요', 5000); return ok; }), L0.folder, !mine); this.value = ''; };
  }
  if (L0.busy) $('#libS').textContent = L0.busy; rows();
  function rows() {
    var q = L0.q.trim().toLowerCase(), l = all.filter(function (i) { return (!L0.folder || i.folder === L0.folder) && (!q || (i.folder + ' ' + i.title).toLowerCase().indexOf(q) >= 0); });
    $('#libL').innerHTML = l.length ? l.map(function (i) { return '<div class="lr' + (ed ? ' ed' : '') + '"><i>' + (i.mime === 'application/pdf' ? 'PDF' : isA(i) ? '음원' : '사진') + '</i><p>' + esc(i.title) + '<small>' + (i.folder && !L0.folder ? esc(i.folder) + ', ' : '') + mb(i.size) + '</small></p>' +
      (ed ? '<select data-mv="' + i.id + '" aria-label="' + esc(i.title) + ' 옮길 폴더"><option value="">폴더 없음</option>' + fs.map(function (f) { return '<option' + (f === i.folder ? ' selected' : '') + '>' + esc(f) + '</option>'; }).join('') + '</select><button class="dl" data-del="' + i.id + '">지우기</button>' : S.joined ? '<button class="gt" data-get="' + i.id + '">' + (L0.got[i.id] || '꺼내기') + '</button>' : '') + '</div>'; }).join('')
      : '<p class="lw">' + (q ? '찾는 자료가 없어요' : L0.folder ? '빈 폴더예요. 아래에서 자료를 넣거나, 「정리하기」로 다른 자료를 옮겨 오세요' : aud ? '아직 넣은 음원이 없어요' : '아직 넣은 책이 없어요') + '</p>';
    $('#libL').querySelectorAll('[data-get]').forEach(function (b) { b.onclick = function () { takeLib(b.dataset.get); }; });
    $('#libL').querySelectorAll('[data-mv]').forEach(function (b) { b.onchange = async function () { b.disabled = true; await rpc('class_lib_move', { p_id: b.dataset.mv, p_folder: b.value }, b.value ? '「' + b.value + '」로 옮겼어요' : '폴더에서 뺐어요'); await loadLib(); }; });
    $('#libL').querySelectorAll('[data-del]').forEach(function (b) { var t = 0; b.onclick = async function () {
      if (Date.now() - t > 4000) { t = Date.now(); b.textContent = '정말 지우기'; setTimeout(function () { if (b.isConnected && Date.now() - t >= 4000) b.textContent = '지우기'; }, 4100); return; }
      b.disabled = true; try { await libCall('/file?id=' + b.dataset.del, { method: 'DELETE' }); toast('지웠어요'); } catch (e) { toast(e.message); } await loadLib();
    }; });
  }
}
function markLib(id, t) { L0.got[id] = t; var b = $('#libL [data-get="' + id + '"]'); if (b) b.textContent = t || '꺼내기'; }
async function libBlob(id, size, pct) { var r = await libCall('/file?id=' + id), rd = r.body.getReader(), a = [], n = 0, p = -1; for (;;) { var c = await rd.read(); if (c.done) break; a.push(c.value); n += c.value.length; var k = Math.floor(n / size * 100); if (k !== p) pct(p = k); } if (n !== size) throw new Error('파일이 덜 받아졌어요. 다시 눌러 주세요'); return a; }
async function takeLib(id) {
  var i = L0.d.items.find(function (x) { return x.id === id; }); if (!i || /%|받는/.test(L0.got[id] || '')) return; markLib(id, '받는 중');
  try {
    var did = 'L' + id.replace(/-/g, ''), has = S.docs.find(function (x) { return x.id === did; });
    if (has) { markLib(id, '꺼냈어요'); $('#lib').close(); return has.kind === 'aud' ? go(did, 1) : S.cur !== did && go(did, S.at[did] || 1); }
    if (i.mime === 'application/pdf') { // 다 받기 전에 첫 쪽부터
      var np = 0; try { var R = peekOf(did, i.size); np = await Promise.race([pdfOf(did).then(function (p) { return p.numPages; }), new Promise(function (_, no) { R.fail = no; setTimeout(no, 20000); })]); } catch (e) { delete RG[did]; delete pdfs[did]; }
      if (!S.joined) return; if (np) { var d = { id: did, kind: 'pdf', name: i.title, size: i.size, pages: np, by: '', mime: '' }; addDoc(d); cast({ t: 'doc', d: d, nf: 1 }); cast({ t: 'rg', id: did }); markLib(id, '꺼냈어요'); if ($('#lib').open) $('#lib').close(); return go(did, 1); }
    }
    var a = await libBlob(id, i.size, function (p) { markLib(id, p + '%'); }); if (!S.joined) return;
    var had = S.docs.length; await upload([new File(a, i.title + ({ 'application/pdf': '.pdf', 'audio/mpeg': '.mp3' }[i.mime] || ''), { type: i.mime })], did); if (S.docs.length === had) return markLib(id, '');
    markLib(id, '꺼냈어요'); if (/^audio/.test(i.mime) || $('#lib').open) $('#lib').close();
  } catch (e) { markLib(id, ''); toast(e.message); }
}
async function putLib(files, folder, shared) {
  var ok = 0, say1 = function (t) { L0.busy = t; var e = $('#libS'); if (e && t) e.textContent = t; };
  for (var k = 0; k < files.length; k++) {
    var f = files[k], m = mimeOf(f), name = f.name.replace(/\.[^.]+$/, '').normalize('NFC'), at = files.length > 1 ? (k + 1) + '/' + files.length + ' ' : ''; if (!m) { toast('PDF, 사진, 음원만 넣을 수 있어요'); continue; }
    try {
      if (/^image/.test(m)) { try { f = await shrink(f); m = f.type || 'image/jpeg'; } catch (e) { throw new Error('이 사진은 열 수 없어요'); } }
      say1(at + name + ' 넣는 중 0%'); var J = { 'Content-Type': 'application/json' }, s = await (await libCall('/start', { method: 'POST', headers: J, body: JSON.stringify({ title: name, folder: folder, mime: m, size: f.size, shared: shared }) })).json(), parts = [], q = new URLSearchParams({ id: s.id, key: s.key, uid: s.uid, size: s.size, sig: s.sig });
      for (var n = 1, o = 0; o < f.size; n++, o += s.part) { var g = f.slice(o, o + s.part), done = null; for (var t = 0; !done; t++) try { done = await (await libCall('/part?n=' + n + '&' + q, { method: 'PUT', body: g })).json(); } catch (e) { if (t > 2) throw e; await new Promise(function (r) { setTimeout(r, 1500 * (t + 1)); }); } parts.push(done); say1(at + name + ' 넣는 중 ' + Math.min(99, Math.floor((o + g.size) / f.size * 100)) + '%'); }
      await libCall('/done', { method: 'POST', headers: J, body: JSON.stringify({ id: s.id, key: s.key, uid: s.uid, size: s.size, sig: s.sig, parts: parts }) }); ok++;
    } catch (e) { toast(name + ': ' + e.message, 6000); }
  }
  say1(''); if (ok) toast(ok > 1 ? '자료 ' + ok + '개를 넣었어요' : '넣었어요'); if ($('#lib') && $('#lib').open) await loadLib();
}

async function upload(files, lid) {
  var mine = 0;
  for (var f of files) {
    if (f.size > MAX_FILE) { toast('500MB보다 큰 파일은 올릴 수 없어요'); continue; }
    var isPdf = /pdf$/i.test(f.type) || /\.pdf$/i.test(f.name), isImg = /^image\//.test(f.type), isAud = /^audio\//.test(f.type) || /\.(mp3|m4a|wav|aac)$/i.test(f.name); if (!isPdf && !isImg && !isAud) { toast('PDF, 사진, 음원(mp3)만 올릴 수 있어요'); continue; }
    var id = lid || rid(), buf = f, pages = 1;
    if (isAud && !await canPlay(f)) { toast('이 음원은 열 수 없어요. mp3 파일로 올려 주세요'); continue; }
    if (isImg && !lid) { try { buf = await shrink(f); } catch (e) { toast('이 사진은 열 수 없어요'); continue; } }
    S.files[id] = buf;
    if (isPdf) try { pages = (await pdfOf(id)).numPages; } catch (e) { delete S.files[id]; toast('이 PDF는 열 수 없어요'); continue; }
    var d = { id: id, kind: isPdf ? 'pdf' : isAud ? 'aud' : 'img', mime: isAud ? audType(f) : '', name: !TEACHER && isImg ? '사진 ' + (S.docs.filter(function (x) { return x.by === ME.name && x.kind === 'img'; }).length + 1) : f.name.replace(/\.[^.]+$/, ''), pages: pages, size: buf.size, by: TEACHER ? '' : ME.name };
    addDoc(d); cast({ t: 'doc', d: d }); if (isAud) { if (!S.au.id || !S.au.play) openAu(id); if (!TEACHER) mine++; } else if (TEACHER) go(id, 1); else { mine++; if (!S.cur) go(id, 1); }
  }
  if (noteOn() && !lid && files.length) toast('올린 자료는 오늘만 보여요. 다음 수업에도 쓸 책은 자료실에서 꺼내 주세요', 6000);
  if (mine) toast(mine > 1 ? '자료 ' + mine + '개를 올렸어요. 선생님께 알려 드렸어요' : '올렸어요. 선생님께 알려 드렸어요');
}
async function shrink(f) { // 사진은 긴 쪽 2,000 으로 줄여 보낸다
  var u = URL.createObjectURL(f), im = new Image(); im.src = u; await im.decode(); var k = Math.min(1, 2000 / Math.max(im.width, im.height)), c = document.createElement('canvas');
  c.width = Math.round(im.width * k); c.height = Math.round(im.height * k); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(u);
  return new Promise(function (r, j) { c.toBlob(function (b) { b ? r(b) : j(); }, 'image/jpeg', .88); });
}
function go(id, page) { if (S.docs.some(function (x) { return x.id === id && x.kind === 'aud'; })) return openAu(id); S.cur = id; var d = doc(); S.page = Math.max(1, Math.min(page, d.pages)); setView({ y: 0 }); openPage(); if (innerWidth <= 1080 && S.docsOpen) { S.docsOpen = false; layout(); } }
var doc = function () { return S.docs.find(function (d) { return d.id === S.cur; }); };
/* 같이 보는 자리: 선생님이든 학생이든 누가 움직여도 모두 같은 쪽, 같은 크기, 같은 자리를 본다(12/27 원장님).
   자리는 종이 너비에 대한 비율이라 화면 크기가 달라도 맞고, 마지막에 움직인 사람을 따른다(n 이 큰 쪽). */
var putAt = [0, 0], movedAt = 0, inkAt = 0, viewT = 0, castT = 0;
function setView(x) { S.v = Object.assign({ x: 0, y: 0 }, S.v, x, { doc: S.cur, page: S.page, z: S.zoom, two: S.two, n: S.v.n + 1, by: ME.id }); if (!castT) castT = setTimeout(function () { castT = 0; if (S.v.by === ME.id) cast(Object.assign({ t: 'view' }, S.v)); }, 'x' in x || !('y' in x) ? 60 : 0); }
function onView(m) {
  if (!(m.n > S.v.n || (m.n === S.v.n && String(m.by) > S.v.by))) return; var f = function (v) { return Math.max(0, Math.min(50, +v || 0)); };
  S.v = { doc: String(m.doc), page: Math.max(1, Math.floor(+m.page) || 1), z: Math.max(.6, Math.min(2.6, +m.z || 1)), two: !!m.two, x: f(m.x), y: f(m.y), n: +m.n, by: String(m.by) }; applyView();
}
function applyView() { // 내가 막 움직이거나 쓰는 중이면 손을 멈춘 뒤에 맞춘다
  clearTimeout(viewT); var now = Date.now(); if (now - movedAt < 250 || now - inkAt < 500) { viewT = setTimeout(applyView, 120); return; }
  var v = S.v, d = S.docs.find(function (x) { return x.id === v.doc; }); if (!d || !$('#stage')) return; var pg = Math.min(v.page, d.pages);
  if (S.cur === v.doc && S.page === pg && S.zoom === v.z && S.two === !!v.two) return putView(); S.two = !!v.two; S.cur = v.doc; S.page = pg; S.zoom = v.z; openPage();
}
function putView() { var p = $('#paper'), st = $('#stage'); if (!p || S.v.doc !== S.cur) return; st.scrollLeft = S.v.x * p.offsetWidth; st.scrollTop = S.v.y * p.offsetWidth; putAt = [st.scrollLeft, st.scrollTop]; st.dataset.w = st.clientWidth + 'x' + st.clientHeight; }
function onScroll() { if (pinch) return; // 내 손으로 움직인 것만 보낸다(맞추느라 움직인 것, 창 크기가 바뀌어 밀린 것은 빼고)
  var p = $('#paper'), st = $('#stage'); if (!p || S.v.doc !== S.cur || S.v.page !== S.page || st.dataset.w !== st.clientWidth + 'x' + st.clientHeight) return;
  var x = Math.max(0, Math.min(st.scrollLeft, st.scrollWidth - st.clientWidth)), y = Math.max(0, Math.min(st.scrollTop, st.scrollHeight - st.clientHeight)); if (Math.abs(x - putAt[0]) < 2 && Math.abs(y - putAt[1]) < 2) return;
  putAt = [x, y]; movedAt = Date.now(); setView({ x: x / p.offsetWidth, y: y / p.offsetWidth });
}
/* 손가락 두 개(12/28 원장님): 움직이는 동안은 종이만 늘였다 줄이고, 손을 떼면 또렷하게 다시 그려 모두에게 보낸다.
   펜으로 쓰는 중에 손바닥이 닿은 것은 세지 않는다. */
var pinch = null, penAt = 0;
/* 손바닥(1/2 원장님): 펜을 켜고 쓸 때 화면에 얹은 손은 없는 것으로 친다. 펜이 닿을 때 이미 닿아 있던 손,
   쓰는 중이나 막 쓴 뒤에 닿은 손, 아주 넓게 닿은 손이 모두 손바닥이다. 손을 뗄 때까지 계속 세지 않는다. */
var rest = {}, penOn = false, resting = function () { return penOn || Object.keys(rest).length > 0; };
function bindPalm(st) {
  var live = {}, wide = function (e) { return Math.max(e.width || 0, e.height || 0) > 90; }, still = function () { var p = $('#paper'); if (p && p.style.transform) { p.style.transition = 'none'; p.style.transform = ''; } pinch = null; };
  st.addEventListener('pointerdown', function (e) {
    if (!S.tool) return;
    if (e.pointerType === 'pen') { penOn = true; penAt = Date.now(); Object.assign(rest, live); return still(); }
    if (e.pointerType !== 'touch') return; live[e.pointerId] = 1; if (penOn || Date.now() - penAt < 600 || wide(e)) rest[e.pointerId] = 1;
  }, true);
  st.addEventListener('pointermove', function (e) { if (S.tool && e.pointerType === 'touch' && live[e.pointerId] && !rest[e.pointerId] && wide(e)) { rest[e.pointerId] = 1; still(); } }, true);
  var off = function (e) { delete live[e.pointerId]; delete rest[e.pointerId]; if (e.pointerType === 'pen') { penOn = false; penAt = Date.now(); } }, clear = function (e) { if (!e.touches.length) { live = {}; rest = {}; penOn = false; } };
  st.addEventListener('pointerup', off); st.addEventListener('pointercancel', off); st.addEventListener('touchend', clear); st.addEventListener('touchcancel', clear);
  st.addEventListener('touchstart', function (e) { if (S.tool && e.cancelable) e.preventDefault(); }, { passive: false }); // 책 옆 빈 곳에 손을 얹어도 화면이 밀리지 않게
}
function bindPinch(st) {
  var two = function (e) { var t = e.touches; return t.length === 2 && t[0].touchType !== 'stylus' && t[1].touchType !== 'stylus' && !resting() && Date.now() - penAt > 600; };
  var at = function (e) { var a = e.touches[0], b = e.touches[1]; return { d: Math.max(20, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)), x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 }; };
  st.addEventListener('touchstart', function (e) {
    if (e.touches.length > 2) return end(); var p = $('#paper'); if (!p || !two(e)) return; if (e.cancelable) e.preventDefault();
    var m = at(e), r = p.getBoundingClientRect(); pinch = { d: m.d, x: m.x, y: m.y, fx: (m.x - r.left) / r.width, fy: (m.y - r.top) / r.width, w: r.width, h: r.height, left: r.left + st.scrollLeft, top: r.top + st.scrollTop, k: 1, on: false, doc: S.cur, page: S.page };
  }, { passive: false });
  st.addEventListener('touchmove', function (e) {
    var g = pinch, p = $('#paper'); if (!g || !p || e.touches.length !== 2) return; if (e.cancelable) e.preventDefault(); movedAt = Date.now();
    var m = at(e), k = m.d / g.d; if (!g.on && Math.abs(k - 1) > .06) { g.on = true; g.d = m.d; k = 1; } if (!g.on) k = 1; // 살짝 떨린 것은 확대로 보지 않는다
    g.k = Math.max(.6, Math.min(2.6, S.zoom * k)) / S.zoom; g.x = m.x; g.y = m.y;
    p.style.transformOrigin = '0 0'; p.style.transform = 'translate(' + (m.x - g.fx * g.w * g.k - g.left + st.scrollLeft) + 'px,' + (m.y - g.fy * g.w * g.k - g.top + st.scrollTop) + 'px) scale(' + g.k + ')';
  }, { passive: false });
  function end() {
    var g = pinch, p = $('#paper'); pinch = null; if (!g || !p) return; p.style.transform = ''; if (g.doc !== S.cur || g.page !== S.page) return;
    var box = st.getBoundingClientRect(), pad = parseFloat(getComputedStyle(st).paddingLeft), w = Math.round(g.w * g.k); if (g.on) S.zoom = Math.round(S.zoom * g.k * 100) / 100;
    p.style.width = w + 'px'; p.style.height = Math.round(g.h * g.k) + 'px'; movedAt = Date.now();
    setView({ x: Math.max(0, Math.max(pad, (st.clientWidth - w) / 2) + g.fx * w - (g.x - box.left)) / w, y: Math.max(0, pad + g.fy * w - (g.y - box.top)) / w }); putView(); if (g.on) openPage();
  }
  st.addEventListener('touchend', end); st.addEventListener('touchcancel', end);
  ['gesturestart', 'gesturechange'].forEach(function (n) { st.addEventListener(n, function (e) { e.preventDefault(); }, { passive: false }); }); // 아이패드가 화면 전체를 늘리지 않게
}
/* 손가락 하나로 옆으로 밀면 쪽이 넘어간다(12/30 원장님). 위아래로 움직이면 그냥 스크롤, 손가락으로 쓰는 중이면 필기다.
   크게 키워 옆이 더 남아 있으면 먼저 거기까지 움직이고, 끝에 닿은 뒤 다시 밀 때 넘긴다. */
function bindSwipe(st) {
  var w = null, slide = function (p, x, ms) { p.style.transition = ms ? 'transform ' + ms + 'ms ease-out' : 'none'; p.style.transform = x ? 'translateX(' + x + 'px)' : ''; };
  var drop = function () { var p = $('#paper'); if (w && w.on && p) slide(p, 0, 160); w = null; };
  st.addEventListener('touchstart', function (e) {
    var t = e.touches[0], p = $('#paper'); if (p) p.style.transition = 'none'; if (e.touches.length > 1) { if (w && w.on && p && !pinch) p.style.transform = ''; w = null; return; } w = null;
    if (!p || t.touchType === 'stylus' || S.tool && !S.pen || resting() || Date.now() - penAt < 600 || t.clientX < 24 || t.clientX > innerWidth - 24) return;
    w = { id: t.identifier, x: t.clientX, y: t.clientY, dx: 0, at: Date.now(), on: false, l: st.scrollLeft <= 1, r: st.scrollLeft >= st.scrollWidth - st.clientWidth - 1, doc: S.cur, page: S.page };
  }, { passive: true });
  st.addEventListener('touchmove', function (e) {
    if (!w || pinch) return; var t = e.touches[0], p = $('#paper'), dx = t.clientX - w.x, dy = t.clientY - w.y; if (!p || w.doc !== S.cur || w.page !== S.page || resting() || Date.now() - penAt < 400) return drop();
    if (!w.on) { if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return; if (Math.abs(dx) < Math.abs(dy) * 1.4 || !(dx > 0 ? w.l : w.r)) { w = null; return; } w.on = true; }
    if (e.cancelable) e.preventDefault(); movedAt = Date.now(); w.dx = dx; var can = dx > 0 ? S.page > 1 : S.page + span() <= doc().pages; slide(p, dx * (can ? 1 : .25), 0);
  }, { passive: false });
  st.addEventListener('touchend', function () {
    var g = w, p = $('#paper'); if (!g || !g.on || !p) { w = null; return; } var n = g.dx > 0 ? -1 : 1, can = n < 0 ? S.page > 1 : S.page + span() <= doc().pages;
    if (!can || g.doc !== S.cur || g.page !== S.page || Math.abs(g.dx) < (Date.now() - g.at < 350 ? 40 : Math.min(160, st.clientWidth * .2))) return drop();
    w = null; slide(p, -n * st.clientWidth, 150); go(S.cur, S.page + n * span());
  });
  st.addEventListener('touchcancel', drop);
}
function zoomBy(k) { // 보던 가운데를 그대로 두고 키운다
  var p = $('#paper'), st = $('#stage'), z = Math.round(Math.max(.6, Math.min(2.6, S.zoom + k)) * 10) / 10; if (z === S.zoom) return; var a = p ? p.offsetWidth : 0, b = a * z / S.zoom, f = a ? (1 / a - 1 / b) / 2 : 0; S.zoom = z;
  setView({ x: Math.max(0, (S.v.x || 0) + st.clientWidth * f), y: Math.max(0, (S.v.y || 0) + st.clientHeight * f) }); openPage();
}

/* ───────── LC 음원 ─────────
   파일은 교재처럼 서로 먼저 보내 두고, 각자 기기에서 튼다. 「누가 언제 무엇을 눌렀나」만 주고받는다.
   누구나(선생님, 학생) 틀고 멈출 수 있고, 마지막에 누른 사람을 따른다(n 이 큰 쪽). */
var auEl = new Audio(), auUrl = '', auTap = false, auDrag = false; auEl.preload = 'auto';
var audType = function (f) { return /^audio\//.test(f.type) ? f.type : /m4a$/i.test(f.name) ? 'audio/mp4' : /wav$/i.test(f.name) ? 'audio/wav' : /aac$/i.test(f.name) ? 'audio/aac' : 'audio/mpeg'; };
function canPlay(f) { return new Promise(function (ok) { var a = new Audio(), u = URL.createObjectURL(new Blob([f], { type: audType(f) })), end = function (v) { clearTimeout(t); a.removeAttribute('src'); URL.revokeObjectURL(u); ok(v); }, t = setTimeout(function () { end(true); }, 6000); a.preload = 'metadata'; a.onloadedmetadata = function () { end(true); }; a.onerror = function () { end(false); }; a.src = u; }); }
var auDoc = function () { return S.docs.find(function (d) { return d.id === S.au.id; }); };
var auReady = function () { return S.au.id && auEl.dataset.id === S.au.id && auEl.readyState > 0; };
function auWant() { return S.au.t + (S.au.play ? (Date.now() - S.au.at) / 1000 * S.au.r : 0); }
function auPos() { return auReady() && !auEl.seeking && (S.au.play ? !auEl.paused : true) ? auEl.currentTime : auWant(); }
function auMsg() { return { t: 'au', id: S.au.id, play: S.au.play, p: auPos(), r: S.au.r, n: S.au.n, by: S.au.by }; }
function auAct(x) { var p = 'p' in x ? x.p : auPos(); S.au = Object.assign({}, S.au, x, { t: Math.max(0, p), at: Date.now(), n: S.au.n + 1, by: ME.id }); delete S.au.p; cast({ t: 'au', id: S.au.id, play: S.au.play, p: S.au.t, r: S.au.r, n: S.au.n, by: ME.id }); auApply(true); buildList(); }
function onAu(m) {
  if (!(m.n > S.au.n || (m.n === S.au.n && String(m.by) > S.au.by))) return;
  var late = (LOG.rtt[LOG.rtt.length - 1] || 0) / 2000; S.au = { id: m.id ? String(m.id) : null, play: !!m.play, t: Math.max(0, +m.p || 0) + (m.play ? late : 0), r: [.8, 1, 1.2, 1.5].indexOf(+m.r) < 0 ? 1 : +m.r, n: +m.n, by: String(m.by), at: Date.now() };
  auApply(true); buildList();
}
function openAu(id) { if (S.au.id !== id) auAct({ id: id, play: false, p: 0 }); if (innerWidth <= 1080 && S.docsOpen) { S.docsOpen = false; layout(); } }
function auApply(jump) {
  var a = S.au, f = S.files[a.id];
  if (!a.id || !f) { auEl.pause(); return paintAu(); }
  if (auEl.dataset.id !== a.id) { auEl.pause(); if (auUrl) URL.revokeObjectURL(auUrl); auUrl = URL.createObjectURL(new Blob([f], { type: (auDoc() || {}).mime || 'audio/mpeg' })); auEl.dataset.id = a.id; auEl.src = auUrl; auEl.load(); }
  if (!auEl.readyState) { paintAu(); return; } // 정보를 읽으면 onloadedmetadata 가 다시 부른다
  auEl.playbackRate = a.r; var w = auWant(), D = auEl.duration;
  if (D && isFinite(D) && w >= D) { a.play = false; a.t = D; w = D; }
  if (Math.abs(auEl.currentTime - w) > (jump ? .15 : .6)) auEl.currentTime = w;
  if (!a.play) auEl.pause(); else if (auEl.paused) { var p = auEl.play(); if (p) p.catch(function (e) { if (!e || e.name !== 'NotAllowedError' || auTap) return; auTap = true; toast('화면을 한 번 눌러 주세요. 음원 소리가 켜져요', 8000); document.addEventListener('pointerdown', function () { auTap = false; auApply(true); }, { once: true }); }); }
  paintAu();
}
auEl.onloadedmetadata = function () { auApply(true); };
auEl.onended = function () { S.au.play = false; S.au.t = auEl.duration || S.au.t; paintAu(); };
auEl.ontimeupdate = function () { paintAu(); };
auEl.onerror = function () { if (S.au.id && auEl.dataset.id === S.au.id) toast('이 음원을 틀지 못했어요. mp3 파일로 다시 올려 주세요'); };
var mmss = function (t) { t = Math.max(0, Math.floor(t || 0)); return Math.floor(t / 60) + ':' + ('0' + t % 60).slice(-2); };
function bindAu() {
  var warned = '', D = function () { return isFinite(auEl.duration) && auEl.duration || 0; };
  $('#auP').onclick = function () {
    if (!S.files[S.au.id]) return toast('음원을 아직 받는 중이에요');
    if (!S.au.play && warned !== S.au.id && Object.values(S.peers).some(function (q) { return q.live && !(q.have && q.have[S.au.id]); })) { warned = S.au.id; return toast('아직 음원을 받는 중인 사람이 있어요. 잠시 뒤에 누르거나, 한 번 더 누르면 바로 틀어요', 5000); }
    auAct(S.au.play ? { play: false } : { play: true, p: D() && auPos() >= D() - .3 ? 0 : auPos() });
  };
  $('#auB').onclick = function () { auAct({ p: auPos() - 5 }); }; $('#auF').onclick = function () { auAct({ p: Math.min(D() || 1e9, auPos() + 5) }); };
  $('#auS').oninput = function () { auDrag = true; $('#auT').textContent = mmss(+this.value); }; $('#auS').onchange = function () { auDrag = false; auAct({ p: +this.value }); };
  $('#auR').onchange = function () { auAct({ r: +this.value }); }; $('#auX').onclick = function () { auAct({ id: null, play: false, p: 0 }); };
  auEl.volume = .5; var can = Math.abs(auEl.volume - .5) < .01; auEl.volume = 1; $('#auV').parentNode.hidden = !can; $('#auV').oninput = function () { auEl.volume = +this.value; }; // 아이패드는 기기 단추로만 조절된다
  auApply();
}
function paintAu() {
  var b = $('#aud'); if (!b) return; var d = auDoc(); b.hidden = !d; if (!d) return; var ok = auReady(), len = ok && isFinite(auEl.duration) ? auEl.duration : 0, pt = S.part[d.id];
  $('#auN').textContent = S.files[d.id] ? d.name : d.name + ' (받는 중 ' + (pt && pt.pct || 0) + '%)';
  var on = S.au.play ? 1 : 0, p = $('#auP'); if (p.dataset.on !== String(on)) { p.dataset.on = on; p.innerHTML = ic(on ? 'pause' : 'play'); p.setAttribute('aria-label', on ? '음원 멈추기' : '음원 틀기'); }
  $('#auR').value = String(S.au.r); if (auDrag) return; var t = Math.min(auPos(), len || 1e9), r = $('#auS'); r.max = Math.max(1, len); r.value = t; r.style.setProperty('--p', (len ? t / len * 100 : 0) + '%'); $('#auT').textContent = mmss(t); $('#auL').textContent = mmss(len);
}
async function openPage() {
  var n = ++drawNo, st = $('#stage'), d = doc(); if (!st) return; if (d) S.at[S.cur] = S.page; buildList(); paintPg();
  if (!d) { st.innerHTML = '<div class="empty">' + ic('document-text-outline') + (TEACHER ? '<p>아래 「올리기」로 교재 PDF나 사진, LC 음원을 올리면<br>학생 화면에도 바로 보여요</p>' : '<p>선생님이 교재를 올리면 여기에 보여요<br>숙제는 아래 「올리기」로 보내 주세요</p>') + '</div>'; return; }
  var pk = canPeek(d); if (pk) { peekOf(d.id, d.size); ensure(d); Object.values(S.peers).forEach(function (q) { askFile(q, d); }); setTimeout(function () { var o = $('#paper'); if (n === drawNo && !(o && o.dataset.k === pkey())) st.innerHTML = '<div class="empty" id="pk">' + ic('document-text-outline') + '<p>이 쪽 여는 중</p></div>'; }, 350); }
  if (d.kind !== 'blank' && !S.files[d.id] && !pk) { st.innerHTML = '<div class="empty">' + ic('document-text-outline') + '<p id="ld">자료 받는 중</p></div>'; Object.values(S.peers).forEach(function (q) { askFile(q, d); }); ensure(d); return; }
  keys().forEach(function (x) { needInk(x).catch(function () { setTimeout(function () { if (doc() === d) needInk(x).catch(function () {}); }, 4000); }); });
  try {
    var src, r, two = span() > 1, pg2 = null;
    if (d.kind === 'pdf') { var pg = await (await pdfOf(d.id)).getPage(S.page), vp = pg.getViewport({ scale: 1 }); r = vp.height / vp.width; src = pg; if (keys()[1]) { pg2 = await (await pdfOf(d.id)).getPage(S.page + 1); vp = pg2.getViewport({ scale: 1 }); r = Math.max(r, vp.height / vp.width); } }
    else if (d.kind === 'img') { var im = new Image(), u = URL.createObjectURL(S.files[d.id]); im.src = u; await im.decode(); URL.revokeObjectURL(u); r = im.height / im.width; src = im; }
    else r = .7;
    if (n !== drawNo || !st.isConnected) return; ratio = r; if (two) r /= 2;
    var w = Math.round(Math.max(260, Math.min(st.clientWidth - 2 * parseFloat(getComputedStyle(st).paddingLeft), two ? 2200 : 1400)) * S.zoom), dpr = Math.min(window.devicePixelRatio || 1, 2), cw = Math.min(Math.round(w * dpr), two ? 4000 : 2800); if (two) cw -= cw % 2;
    var t = document.createElement('canvas'); t.width = cw; t.height = Math.round(cw * r); var g = t.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, t.width, t.height);
    if (d.kind === 'pdf') { var pw = two ? cw / 2 : cw, both = [src, pg2];
      for (var o = 0; o < 2 && both[o]; o++) { var x = both[o], h = t, hg = g; if (two) { h = document.createElement('canvas'); h.width = pw; h.height = t.height; hg = h.getContext('2d'); hg.fillStyle = '#fff'; hg.fillRect(0, 0, pw, h.height); }
        await x.render({ canvasContext: hg, viewport: x.getViewport({ scale: pw / x.getViewport({ scale: 1 }).width }) }).promise; if (n !== drawNo) return; if (two) { g.drawImage(h, o * pw, 0); h.width = h.height = 0; } } } else if (src) g.drawImage(src, 0, 0, t.width, t.height);
    if (two) { g.fillStyle = '#c9d2e3'; g.fillRect(cw / 2 - 1, 0, 2, t.height); if (!keys()[1]) { g.fillStyle = '#eef2f9'; g.fillRect(cw / 2 + 1, 0, cw / 2, t.height); } }
    if (n !== drawNo || !st.isConnected) return;
    if (!$('#paper')) { st.innerHTML = '<div class="paper" id="paper"><canvas id="pgc"></canvas><canvas id="ink"></canvas></div>'; bindInk(); }
    var pa = $('#paper'), c = $('#pgc'), k = $('#ink'); pa.style.transition = 'none'; pa.style.transform = ''; pa.style.width = w + 'px'; pa.style.height = Math.round(w * r) + 'px'; putView();
    c.width = k.width = t.width; c.height = k.height = t.height; c.getContext('2d').drawImage(t, 0, 0); pa.dataset.k = pkey(); paintInk(); if (d.kind === 'pdf') ahead(d);
  } catch (e) { console.warn('page', e); if (n === drawNo) { st.innerHTML = '<div class="empty">' + ic('alert-circle') + '<p>이 쪽을 열지 못했어요</p></div>'; } }
}

/* ───────── 펜 ───────── 좌표는 종이 너비를 10000 으로 본 숫자 */
/* 두 쪽 보기(12/28 원장님): 종이 한 장에 나란히 그린다. 필기는 쪽마다 따로, 그 쪽 너비를 10000 으로 본다 */
var span = function () { var d = doc(); return S.two && d && d.pages > 1 ? 2 : 1; };
var keys = function () { var d = doc(), l = [S.cur + ':' + S.page]; if (span() > 1 && S.page < d.pages) l.push(S.cur + ':' + (S.page + 1)); return l; };
var mine = [];
var findInk = function (k, id) { return (S.strokes[k] || []).find(function (s) { return s.id === id; }); };
function putInk(s) { if (!s || S.dead[s.id] || !Array.isArray(s.p)) return; var l = S.strokes[s.k] = S.strokes[s.k] || [], o = l.find(function (x) { return x.id === s.id; }); if (o) { if (s.p.length <= o.p.length) return; o.p = s.p; touch(s.k); } else touch(s.k), l.push({ id: s.id, k: s.k, by: s.by, c: /^#[0-9a-f]{6}$/i.test(s.c) ? s.c : '#1f5fe0', h: s.h ? 1 : 0, w: [1, 2, 3].indexOf(s.w) < 0 ? 2 : s.w, p: s.p }); }
function killInk(id) { S.dead[id] = 1; Object.keys(S.strokes).forEach(function (k) { var l = S.strokes[k].filter(function (s) { return s.id !== id; }); if (l.length < S.strokes[k].length) { S.strokes[k] = l; touch(k); } }); }
var thick = function (s) { return (s.h ? [0, 130, 210, 320] : [0, 15, 28, 56])[s.w || 2]; };
var inkRaf;
function paintInk() { if (inkRaf) return; inkRaf = requestAnimationFrame(function () {
  inkRaf = 0; var c = $('#ink'); if (!c) return; var g = c.getContext('2d'), z = c.width / span() / 10000; g.clearRect(0, 0, c.width, c.height); g.lineCap = g.lineJoin = 'round';
  keys().forEach(function (kk, side) { g.setTransform(1, 0, 0, 1, side * c.width / 2, 0); (S.strokes[kk] || []).forEach(function (s) { var p = s.p; if (p.length < 2) return; g.strokeStyle = s.c; g.globalAlpha = s.h ? .42 : 1; g.lineWidth = thick(s) * z; g.lineCap = s.h ? 'butt' : 'round'; g.beginPath(); g.moveTo(p[0] * z, p[1] * z); if (p.length === 2) g.lineTo(p[0] * z + (s.h ? thick(s) * z / 2 : .1), p[1] * z);
    for (var i = 2; i < p.length; i += 2) { var j = i + 2 < p.length; g.quadraticCurveTo(p[i] * z, p[i + 1] * z, j ? (p[i] + p[i + 2]) / 2 * z : p[i] * z, j ? (p[i + 1] + p[i + 3]) / 2 * z : p[i + 1] * z); } g.stroke(); }); }); g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1;
}); }
function near(s, p, R) { // 점이 아니라 이은 선까지의 거리로 본다(빨리 그은 줄도 지워지게)
  var a = s.p; for (var i = 0; i < a.length; i += 2) { var x = a[i], y = a[i + 1], dx = i + 2 < a.length ? a[i + 2] - x : 0, dy = i + 2 < a.length ? a[i + 3] - y : 0, l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((p[0] - x) * dx + (p[1] - y) * dy) / l)) : 0; if (Math.hypot(x + dx * t - p[0], y + dy * t - p[1]) < R) return true; } return false;
}
function bindInk() {
  var c = $('#ink'), now = null, pend = [], sendRaf = 0, fingers = {}, rect;
  var sideOf = function (e) { return span() > 1 && e.clientX - rect.left > rect.width / 2 ? 1 : 0; };
  var pt = function (e, side) { var n = span(), w = rect.width / n, x = Math.round((e.clientX - rect.left - side * w) / w * 10000); return [n > 1 ? Math.max(0, Math.min(10000, x)) : x, Math.round((e.clientY - rect.top) / w * 10000)]; }; // 쓰기 시작한 쪽을 벗어나지 않게
  var flush = function () { sendRaf = 0; if (now && pend.length) cast({ t: 'pt', k: now.k, id: now.id, p: pend }); pend = []; };
  var wipe = function (e) { var sd = sideOf(e), p = pt(e, sd), hit = (S.strokes[keys()[sd]] || []).filter(function (s) { return near(s, p, 110 + thick(s) / 2); }).map(function (s) { return s.id; }); if (hit.length) { hit.forEach(killInk); cast({ t: 'del', ids: hit }); paintInk(); } };
  var scrub = function () { if (!now || !now.touch) return; var id = now.id; now = null; pend = []; killInk(id); cast({ t: 'del', ids: [id] }); paintInk(); }; // 손바닥이 그은 자국은 지운다
  c.addEventListener('pointerdown', function (e) {
    if (e.button > 0) return; if (S.tool) inkAt = Date.now(); e.preventDefault(); if (rest[e.pointerId]) return; if (e.pointerType === 'pen') { scrub(); fingers = {}; } rect = c.getBoundingClientRect(); try { c.setPointerCapture(e.pointerId); } catch (x) {}
    if (e.pointerType === 'pen') { S.pen = true; penAt = Date.now(); }
    if (e.pointerType === 'touch') { fingers[e.pointerId] = [e.clientX, e.clientY]; var many = Object.keys(fingers).length > 1;
      if (S.pen || many) { if (many) scrub(); return; } } // 펜슬을 쓰는 기기에서 손가락은 화면 넘기기
    if (S.tool === 'del') { now = { del: 1, pid: e.pointerId }; return wipe(e); }
    var sd = sideOf(e), kk = keys()[sd]; if (!kk) return; now = { id: rid(), k: kk, side: sd, by: ME.id, c: S.col[S.tool], h: S.tool === 'hl' ? 1 : 0, w: S.wd[S.tool], p: pt(e, sd), pid: e.pointerId, touch: e.pointerType === 'touch' };
    mine.push(now.id); putInk(now); cast({ t: 'ink', s: [{ id: now.id, k: now.k, by: now.by, c: now.c, h: now.h, w: now.w, p: now.p }] }); paintInk();
  });
  c.addEventListener('pointermove', function (e) {
    if (e.pointerType === 'pen') penAt = Date.now();
    if (rest[e.pointerId]) { if (now && now.pid === e.pointerId) scrub(); delete fingers[e.pointerId]; return; }
    var f = fingers[e.pointerId];
    if (f && (S.pen || Object.keys(fingers).length > 1)) { if (!pinch && !resting() && Date.now() - penAt > 400) { var n = Object.keys(fingers).length, st = $('#stage'); st.scrollTop -= (e.clientY - f[1]) / n; st.scrollLeft -= (e.clientX - f[0]) / n; } fingers[e.pointerId] = [e.clientX, e.clientY]; return; }
    if (!now || now.pid !== e.pointerId) return; inkAt = Date.now(); rect = c.getBoundingClientRect(); if (now.del) return wipe(e);
    var s = findInk(now.k, now.id); if (!s) return; var ev = e.getCoalescedEvents ? e.getCoalescedEvents() : []; if (!ev.length) ev = [e];
    ev.forEach(function (x) { var p = pt(x, now.side), l = s.p.length; if (Math.abs(p[0] - s.p[l - 2]) + Math.abs(p[1] - s.p[l - 1]) < 8) return; s.p.push(p[0], p[1]); pend.push(p[0], p[1]); }); touch(now.k);
    paintInk(); if (!sendRaf) sendRaf = requestAnimationFrame(flush);
  });
  var up = function (e) { delete fingers[e.pointerId]; if (now && now.pid === e.pointerId) { flush(); now = null; } };
  c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
  c.addEventListener('touchstart', function (e) { if (S.tool) e.preventDefault(); }, { passive: false }); c.addEventListener('touchmove', function (e) { if (S.tool) e.preventDefault(); }, { passive: false });
}
function undo() { var l = [].concat.apply([], keys().map(function (k) { return S.strokes[k] || []; })).filter(function (s) { return s.by === ME.id; }).sort(function (a, b) { return mine.indexOf(a.id) - mine.indexOf(b.id); }), s = l[l.length - 1]; if (!s) return toast('되돌릴 글씨가 없어요'); killInk(s.id); cast({ t: 'del', ids: [s.id] }); paintInk(); }

/* ───────── 화면 ───────── */
function viewRoom() {
  var b = function (id, i, t, x) { return '<button id="' + id + '" ' + (x || '') + '>' + ic(i) + '<span>' + t + '</span></button>'; };
  var share = navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia, snd = share && TEACHER && !isPad();
  app.innerHTML = '<div class="room"><header class="top"><img src="logo.png" alt="완벽한토익"><span class="t">비대면 수업</span><div class="r"><span id="net" role="status">' + ic('cellular') + '<em style="font-style:normal">기다리는 중</em></span><span>' + ic('time-outline') + '<em id="tm" style="font-style:normal">방금 시작</em></span></div></header>' +
    '<section class="aud" id="aud" aria-label="음원" hidden><button id="auP" class="pl"></button><button id="auB">5초 뒤로</button><button id="auF">5초 앞으로</button><b id="auN"></b><div class="tl"><span id="auT">0:00</span><input type="range" id="auS" min="0" max="1" step="0.1" value="0" aria-label="들을 곳"><span id="auL">0:00</span></div><select id="auR" aria-label="빠르기"><option value="0.8">0.8배</option><option value="1" selected>1배</option><option value="1.2">1.2배</option><option value="1.5">1.5배</option></select><label class="vo">' + ic('volume-high-outline') + '<input type="range" id="auV" min="0" max="1" step="0.05" value="1" aria-label="내 음원 소리 크기"></label><button id="auX" aria-label="음원 닫기">' + ic('close') + '</button></section>' +
    '<section class="sndbar" id="sndbar" aria-label="소리 연결" hidden><i id="sndD"></i><p><b id="sndT" role="status"></b><span id="sndH">옆 탭에서 음원을 틀면 학생에게 들려요. 다른 탭으로 바꾸려면 끊고 다시 연결해 주세요.</span></p><button id="sndX">소리 끊기</button></section>' +
    '<div class="mid" id="mid"><aside class="list" id="list"></aside><section class="stagebox"><div class="stage" id="stage"></div><div class="pg" id="pg"></div><div class="shotbox" id="shotbox" hidden><div class="shothead"><p id="shotname"></p><button id="turn">' + ic('refresh-outline') + '화면 돌리기</button><button id="fs2"></button></div><div class="shotwrap"><video id="shot" autoplay playsinline muted></video></div></div><div class="newdoc" id="newdoc" role="status" hidden></div><div class="newdoc" id="who" role="status" hidden></div><div class="warn" id="warn" hidden></div></section>' +
    '<aside class="side"><div class="tiles" id="tiles"></div><section class="chat" id="chat" aria-label="채팅"><div class="msgs" id="msgs"></div><form id="cf"><input id="ci" aria-label="채팅 쓰기" placeholder="메시지" maxlength="500" autocomplete="off"><button aria-label="보내기">' + ic('send') + '</button></form></section></aside></div>' +
    '<nav class="bar"><div class="tools" id="tools" hidden></div>' + b('bMic', 'mic', '마이크') + b('bCam', 'videocam', '카메라') + (share ? b('bScr', 'desktop-outline', '화면 공유') : '') + (snd ? b('bSnd', 'volume-high-outline', '소리 연결') : '') + b('bDoc', 'folder-open-outline', '자료') + b('bUp', 'add', '올리기') + b('bPen', 'pencil', '펜') + b('bChat', 'chatbubble-outline', '채팅') + b('bOut', 'exit-outline', TEACHER ? '수업 끝내기' : '나가기', 'class="out"') + '</nav></div>' +
    '<input type="file" id="file" accept="application/pdf,image/*,audio/*,.mp3,.m4a,.wav" multiple hidden>';
  if (innerWidth <= 1080) S.docsOpen = false; if (innerWidth <= 700 || innerHeight > innerWidth) S.chatOpen = false;
  $('#bMic').onclick = function () { if (!cur('a')) return toast('마이크가 없어요'); S.mic = !S.mic; applyMe(); };
  $('#bCam').onclick = async function () {
    S.cam = !S.cam; if (!S.cam) { var v = cur('v'); if (v) { v.stop(); S.stream.removeTrack(v); } } else try { (await navigator.mediaDevices.getUserMedia({ video: V_OPT })).getVideoTracks().forEach(function (t) { S.stream.addTrack(t); }); } catch (e) { S.cam = false; toast('카메라를 켜지 못했어요'); }
    applyMe();
  };
  if (share) $('#bScr').onclick = shareScreen; if (snd) { $('#bSnd').onclick = linkSound; $('#sndX').onclick = stopSound; paintSnd(); }
  $('#bDoc').onclick = function () { S.docsOpen = !S.docsOpen; layout(); };
  $('#bUp').onclick = function () { $('#file').click(); };
  $('#bPen').onclick = function () { if (!S.tool && !$('#shotbox').hidden) return toast('공유 화면 위에는 아직 쓸 수 없어요'); if (!S.tool && !S.cur) return toast('자료를 먼저 열어 주세요'); S.tool = S.tool ? null : S.last; paintTools(); };
  $('#bChat').onclick = function () { S.chatOpen = !S.chatOpen; $('#bChat').classList.remove('off'); layout(); };
  var sure = 0; $('#bOut').onclick = function () { if (Date.now() - sure > 4000) { sure = Date.now(); return toast('끝내려면 한 번 더 눌러 주세요'); } if (TEACHER) cast({ t: 'end' }); if (NOTE) toast('필기를 저장하는 중이에요', 8000); Promise.race([NOTE ? noteFlush() : new Promise(function (r) { setTimeout(r, 250, true); }), new Promise(function (r) { setTimeout(r, 8000, false); })]).then(function (ok) { S.noteOk = ok; finish('수업이 끝났어요'); }); };
  $('#cf').onsubmit = function (e) { e.preventDefault(); var x = $('#ci').value.trim(); if (!x) return; cast({ t: 'chat', x: x }); addChat(ME.name, x, true); $('#ci').value = ''; };
  $('#file').onchange = function () { upload(Array.from(this.files)); this.value = ''; };
  $('#stage').addEventListener('scroll', onScroll, { passive: true }); bindPalm($('#stage')); bindPinch($('#stage')); bindSwipe($('#stage'));
  var rT; new ResizeObserver(function () { clearTimeout(rT); rT = setTimeout(function () { if ($('#stage')) openPage(); }, 180); }).observe($('#stage'));
  $('#fs2').onclick = function () { setFull(!S.full); }; paintFsShot();
  $('#turn').onclick = function () { var v = $('#shot'), a = ((+v.dataset.a || 0) + 90) % 360; v.dataset.a = a; };
  layout(); buildTiles(); paintBar(); openPage(); bindAu();
}
function layout() { $('#mid').classList.toggle('docs', S.docsOpen); $('#list').hidden = !S.docsOpen; $('#chat').hidden = !S.chatOpen; $('#bDoc').setAttribute('aria-pressed', S.docsOpen); $('#bChat').setAttribute('aria-pressed', S.chatOpen); }
function paintBar() {
  var f = function (id, on, a, b, t) { var e = $(id); if (!e) return; e.classList.toggle('off', !on); e.setAttribute('aria-pressed', on); e.innerHTML = ic(on ? a : b) + '<span>' + t + '</span>'; };
  f('#bMic', S.mic && !!cur('a'), 'mic', 'mic-off', S.mic && cur('a') ? '마이크' : '마이크 꺼짐'); f('#bCam', S.cam && !!cur('v'), 'videocam', 'videocam-off', S.cam && cur('v') ? '카메라' : '카메라 꺼짐');
  var s = $('#bScr'); if (s) { s.setAttribute('aria-pressed', !!S.shot); s.lastChild.textContent = S.shot ? '공유 멈추기' : '화면 공유'; } paintSnd();
}
var sureRm = '', rmT;
function buildList() {
  var l = $('#list'); if (!l) return; l.innerHTML = '<h2>수업 자료</h2>' + (GUEST ? '<p class="nb"><span>이번 수업은 저장되지 않고 있어요</span></p>' : NOTE ? '<p class="nb"><b>' + esc(NOTE.names) + '</b> 학생 노트<span id="nbS" role="status">' + esc(noteMsg) + '</span></p>' : ''); S.docs.forEach(function (d) { var b = document.createElement('button'); b.textContent = d.name; if (d.by) { var by = document.createElement('small'); by.textContent = d.by + ' 학생'; b.append(by); } var pr = Object.values(S.peers).map(function (q) { return q.prog && q.prog[d.id]; }).filter(function (p) { return p >= 0 && p < 100; }); if (pr.length) b.append(' (보내는 중 ' + Math.min.apply(null, pr) + '%)'); if (d.kind === 'aud') { b.classList.add('mu'); b.insertAdjacentHTML('afterbegin', ic('musical-notes-outline')); } b.setAttribute('aria-current', d.id === S.cur || d.id === S.au.id); b.onclick = function () { if (d.id !== S.cur) go(d.id, S.at[d.id] || 1); }; if (!TEACHER) return l.append(b);
    var w = document.createElement('div'), x = document.createElement('button'); w.className = 'dr'; x.className = 'rm'; x.innerHTML = ic('trash-outline'); x.setAttribute('aria-label', d.name + ' 지우기'); if (sureRm === d.id) { x.classList.add('on'); x.textContent = '정말 지우기'; }
    x.onclick = function () { if (sureRm !== d.id) { sureRm = d.id; buildList(); toast(d.kind === 'aud' ? '이 음원을 목록에서 빼려면 한 번 더 눌러 주세요' : '이 책과 필기를 지우려면 한 번 더 눌러 주세요', 4000); clearTimeout(rmT); rmT = setTimeout(function () { sureRm = ''; buildList(); }, 4000); return; } sureRm = ''; clearTimeout(rmT); removeDoc(d); }; w.append(b, x); l.append(w); });
  l.insertAdjacentHTML('beforeend', (TEACHER ? '<button class="add" id="lbB">' + ic('folder-open-outline') + '자료실에서 꺼내기</button>' : '') + '<button class="add" id="ad"' + (TEACHER ? ' style="margin-top:0"' : '') + '>' + ic('add') + (TEACHER ? '자료 올리기' : '숙제 올리기') + '</button>' + (TEACHER ? '<button class="add" id="bl" style="margin-top:0">' + ic('easel-outline') + '빈 칠판</button>' : ''));
  $('#ad').onclick = function () { $('#file').click(); }; if ($('#lbB')) $('#lbB').onclick = openLib;
  if ($('#bl')) $('#bl').onclick = function () { var n = S.docs.filter(function (d) { return d.kind === 'blank'; }).length + 1, d = { id: rid(), kind: 'blank', name: '칠판 ' + n, pages: 20 }; addDoc(d); cast({ t: 'doc', d: d }); go(d.id, 1); };
}
/* 전체 화면은 보는 사람 기기에서만 바뀐다. 아이패드는 손가락으로 내리면 브라우저 전체 화면이 풀려서 화면 안에서만 넓힌다 */
function setFull(on) {
  var r = $('.room'); if (!r || S.full === on) return; S.full = on; r.classList.toggle('full', on); var h = document.documentElement, up = document.fullscreenElement;
  if (on && !isPad() && h.requestFullscreen) h.requestFullscreen().then(function () { if (!S.full) document.exitFullscreen(); }, function () {}); else if (!on && up) document.exitFullscreen().catch(function () {});
  paintPg(); paintFsShot();
}
function paintFsShot() { var b = $('#fs2'); if (b) b.innerHTML = ic(S.full ? 'contract-outline' : 'expand-outline') + (S.full ? '전체 화면 끝내기' : '전체 화면'); }
document.addEventListener('fullscreenchange', function () { if (!document.fullscreenElement && S.full) setFull(false); });
function paintPg() {
  var e = $('#pg'), d = doc(); if (!e) return; e.hidden = !d; if (!d) return;
  e.innerHTML = '<button id="pv1" aria-label="앞 쪽">' + ic('chevron-back') + '</button><span><input id="pn" inputmode="numeric" aria-label="쪽 번호" value="' + S.page + '">' + (keys()[1] ? '-' + (S.page + 1) : '') + ' / ' + d.pages + '</span><button id="nx" aria-label="다음 쪽">' + ic('chevron-forward') + '</button><button id="zo" aria-label="작게">' + ic('remove') + '</button><button id="zi" aria-label="크게">' + ic('add') + '</button>' + (d.pages > 1 ? '<button id="tw" aria-pressed="' + S.two + '">' + ic('book-outline') + '<em>두 쪽 보기</em></button>' : '');
  e.insertAdjacentHTML('beforeend', '<button id="fp" aria-pressed="' + !!S.tool + '">' + ic('pencil') + '<em>펜</em></button><button id="fs">' + ic(S.full ? 'contract-outline' : 'expand-outline') + '<em>' + (S.full ? '전체 화면 끝내기' : '전체 화면') + '</em></button>');
  $('#fp').onclick = function () { $('#bPen').click(); }; $('#fs').onclick = function () { setFull(!S.full); };
  if ($('#tw')) $('#tw').onclick = function () { S.two = !S.two; setView({ x: 0, y: 0 }); openPage(); };
  $('#pn').onfocus = function () { this.select(); }; $('#pn').onchange = function () { var n = parseInt(this.value, 10); if (n) go(S.cur, n); else this.value = S.page; };
  $('#pv1').disabled = S.page <= 1; $('#nx').disabled = S.page + span() > d.pages; $('#pv1').onclick = function () { go(S.cur, S.page - span()); }; $('#nx').onclick = function () { go(S.cur, S.page + span()); };
  $('#zo').onclick = function () { zoomBy(-.2); }; $('#zi').onclick = function () { zoomBy(.2); };
}
var COLORS = { pen: [['#14213b', '검정'], ['#6b7688', '회색'], ['#d63a4a', '빨강'], ['#f0761a', '주황'], ['#e2559b', '분홍'], ['#8a5a34', '갈색'], ['#17834a', '초록'], ['#16a3c9', '하늘'], ['#1f5fe0', '파랑'], ['#7a3fc4', '보라']],
  hl: [['#ffd60a', '노랑'], ['#ffa63d', '주황'], ['#ff7a70', '빨강'], ['#ff7eb6', '분홍'], ['#c79bff', '보라'], ['#4fc3f7', '하늘'], ['#3fd9c4', '민트'], ['#5fdc6b', '연두']] };
/* 도구 그림: Phosphor 연필, 형광펜, 지우개 윤곽을 따라 칸마다 칠한다. 0 = 지금 고른 색, 1 = 그 색을 어둡게 */
var ART = {
  pen: ['M227.31,73.37,182.63,28.68a16,16,0,0,0-22.63,0L52,137 24,232 119,204 227.31,96a16,16,0,0,0,0-22.63Z',
    [['M52,137 24,232 119,204Z', '#f8dfb8'], ['M33,201 24,232 55,223Z', 0], ['M52,137 136,53 158,75 74,159Z', 0], ['M74,159 158,75 181,98 97,182Z', 0], ['M97,182 181,98 203,120 119,204Z', 1], ['M136,53 146,43 213,110 203,120Z', '#c3cad8'], ['M146,43 160,28.68a16,16,0,0,1,22.63,0L227.31,73.37a16,16,0,0,1,0,22.63L213,110Z', '#f4a9b8']]],
  hl: ['M21,213 64,225 109,196 141,186 243,85 243,73 187,17 175,17 74,119 64,151Z', [['M21,213 64,225 109,196 64,151Z', 0], ['M64,151 109,196 141,186 156,172 88,104 74,119Z', '#14213b'], ['M88,104 156,172 243,85 243,73 187,17 175,17Z', '#fff'], ['M103,89 171,157 192,135 125,68Z', 0]]],
  del: ['M225,80.4,183.6,39a24,24,0,0,0-33.94,0L31,157.66a24,24,0,0,0,0,33.94L62,222H118L225,114.34A24,24,0,0,0,225,80.4Z', [['M96,93 171,168 118,222H62L31,191.6a24,24,0,0,1,0-33.94Z', '#f4a9b8']]]
};
function toolArt(k, n, halo) {
  var a = ART[k], c = S.col[k] || '#fff', line = ' fill="none" stroke-linejoin="round" stroke=';
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-2 -6 262 262" width="' + n + '" height="' + n + '" aria-hidden="true">' + (halo ? '<path d="' + a[0] + '"' + line + '"#fff" stroke-width="34"/>' : '') + '<path d="' + a[0] + '" fill="#fff"/>' + a[1].map(function (x) { return '<path d="' + x[0] + '" fill="' + (x[1] === 0 || x[1] === 1 ? c : x[1]) + '"/>' + (x[1] === 1 ? '<path d="' + x[0] + '" fill="#14213b" fill-opacity=".28"/>' : ''); }).join('') + '<path d="' + a[0] + '"' + line + '"#14213b" stroke-width="11"/></svg>';
}
function cursorOf(k) { // 마우스 모양: 끝이 써지는 자리. 지우개는 지워지는 크기를 보이는 동그라미
  var v = k === 'del' ? '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><circle cx="12" cy="12" r="10" fill="#fff" fill-opacity=".7" stroke="#14213b" stroke-width="2"/></svg>' : toolArt(k, 32, true);
  return 'url("data:image/svg+xml,' + encodeURIComponent(v).replace(/'/g, '%27') + '") ' + (k === 'del' ? '12 12' : k === 'hl' ? '3 27' : '3 29') + ', crosshair';
}
var TOOLS = [['pen', '펜'], ['hl', '형광펜'], ['del', '지우개']];
function paintTools() {
  var t = $('#tools'), on = !!S.tool, k = S.tool; t.hidden = !on; $('#bPen').setAttribute('aria-pressed', on); if ($('#fp')) $('#fp').setAttribute('aria-pressed', on); $('#stage').classList.toggle('pen', on); if (!on) return; S.last = k; $('#stage').style.setProperty('--cur', cursorOf(k));
  var bt = function (a, v, now, name, inner) { return '<button data-' + a + '="' + v + '"' + (name ? ' aria-label="' + name + '"' : '') + ' aria-pressed="' + (now === v) + '">' + inner + '</button>'; };
  t.innerHTML = '<div class="seg">' + TOOLS.map(function (x) { return bt('t', x[0], k, '', toolArt(x[0], 27) + '<span>' + x[1] + '</span>'); }).join('') + '</div>' +
    (k === 'del' ? '<p>지울 글씨를 문지르세요</p>' : '<div class="cols">' + COLORS[k].map(function (c) { return bt('c', c[0], S.col[k], c[1], '<b style="background:' + c[0] + '"></b>'); }).join('') + '</div><div>' + [[1, '가늘게'], [2, '보통'], [3, '굵게']].map(function (w) { return bt('w', w[0], S.wd[k], w[1], '<u style="height:' + (k === 'hl' ? w[0] * 5 + 3 : w[0] * 2.5) + 'px;background:' + S.col[k] + '"></u>'); }).join('') + '</div>') +
    '<div><button data-u="1" aria-label="되돌리기">' + ic('arrow-undo-outline') + '</button>' + (TEACHER ? '<button data-x="1" aria-label="이 쪽 모두 지우기">' + ic('trash-outline') + '</button>' : '') + '</div>';
  var sure = 0; t.querySelectorAll('button').forEach(function (b) { b.onclick = function () { var d = b.dataset; if (d.c) S.col[k] = d.c; else if (d.w) S.wd[k] = +d.w; else if (d.t) S.tool = d.t; else if (d.u) return undo(); else if (d.x) { if (Date.now() - sure > 4000) { sure = Date.now(); return toast(keys()[1] ? '두 쪽 글씨를 모두 지우려면 한 번 더 눌러 주세요' : '이 쪽 글씨를 모두 지우려면 한 번 더 눌러 주세요'); } var ids = [].concat.apply([], keys().map(function (k) { return S.strokes[k] || []; })).map(function (s) { return s.id; }); ids.forEach(killInk); cast({ t: 'del', ids: ids }); return paintInk(); } paintTools(); }; });
}
/* 같은 선생님이 두 기기로 들어왔을 때: 마이크도 카메라도 없는 쪽은 얼굴 칸을 빼고, 그 기기에서는 수업 소리를 내지 않는다(패드 마이크로 되돌아가 울린다) */
function lit(st) { return !!(st.mic || st.cam); }
function mySt() { return { mic: S.mic && !!cur('a'), cam: S.cam && !!cur('v') }; }
function twins(q) { return Object.values(S.peers).filter(function (p) { return p !== q && p.live && p.role === 't' && p.name === (q ? q.name : ME.name); }).map(function (p) { return p.st; }).concat(q && ME.role === 't' && ME.name === q.name ? [mySt()] : []); }
function spare(q) { return (q ? q.role : ME.role) === 't' && !lit(q ? q.st : mySt()) && twins(q).some(lit); }
function quiet() { return !!S.mode && !mySt().mic || ME.role === 't' && !mySt().mic && twins(null).some(function (x) { return x.mic; }); }
function hush() { var m = quiet(); Object.values(S.peers).forEach(function (q) { [q.ae, q.se].forEach(function (a) { if (a) a.muted = m; }); }); auEl.muted = m; }
function buildTiles() {
  var t = $('#tiles'); if (!t) return; var keep = {};
  var put = function (id, name, st, stream, me) {
    keep[id] = 1; var e = t.querySelector('[data-id="' + id + '"]'); if (!e) { e = document.createElement('div'); e.className = 'tile' + (me ? ' me' : ''); e.dataset.id = id; e.innerHTML = '<p></p><video autoplay playsinline muted></video><span></span>'; t.append(e); }
    var v = $('video', e); if (stream && v.srcObject !== stream) { v.srcObject = stream; play(v); } v.hidden = !st.cam || !stream || !!st.away; var pt = st.away ? '다른 화면 보는 중' : st.cam ? '' : name; if ($('p', e).textContent !== pt) $('p', e).textContent = pt; var h = ic(st.mic ? 'mic' : 'mic-off') + esc(name) + (me ? ' (나)' : ''); if ($('span', e).dataset.h !== h) { $('span', e).innerHTML = h; $('span', e).dataset.h = h; }
  };
  Object.values(S.peers).forEach(function (q) { if (!spare(q)) put(q.id, q.name, q.st, q.ms, false); });
  var mv = cur('v'); if (mv && (!S.self || S.self.getTracks()[0] !== mv)) S.self = new MediaStream([mv]);
  if (!spare(null)) put('me', ME.name, { mic: S.mic && !!cur('a'), cam: S.cam && !!mv }, S.self, true);
  t.querySelectorAll('.tile').forEach(function (e) { if (!keep[e.dataset.id]) e.remove(); });
  hush(); share2();
}
function play(v) { var p = v.play && v.play(); if (p) p.catch(function (e) { if (e && e.name === 'NotAllowedError' && !S.tapWait) { S.tapWait = true; toast('화면을 한 번 눌러 주세요. 소리가 켜져요', 8000); document.addEventListener('pointerdown', function () { S.tapWait = false; document.querySelectorAll('audio,video').forEach(function (m) { if (m.srcObject) m.play().catch(function () {}); }); }, { once: true }); } }); }
function attach(q) {
  var au = function (o, s) { o = o || document.body.appendChild(document.createElement('audio')); o.autoplay = true; o.srcObject = s; play(o); return o; };
  q.ae = au(q.ae, q.as); q.se = au(q.se, q.sa); if (q.vad) q.vad.stop(); q.vad = null; buildTiles(); paintShot();
}
function paintShot() { var v = $('#shot'); if (!v) return; var q = Object.values(S.peers).find(function (p) { return p.st.screen && p.ss; }); $('#shotbox').hidden = !q; if (q) $('#shotname').textContent = q.name + ' 화면'; var s = q ? q.ss : null; if (v.srcObject !== s) { v.srcObject = s; if (s) play(v); } }
async function shareScreen() {
  if (S.shot) return stopShare(); try { S.shot = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 12, max: 20 } }, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }); } catch (e) { S.shot = null; return; }
  var v = S.shot.getVideoTracks()[0]; v.contentHint = 'detail'; v.onended = stopShare; pushShot(); toast('내 화면을 보여 주고 있어요');
}
/* 옆 탭 소리만 보내기. 화면은 보내지 않으니 학생은 보던 책을 그대로 본다 */
function sndTrack() { return S.shot && S.shot.getAudioTracks()[0] || S.snd && S.snd.getAudioTracks()[0] || null; }
var sndT, sndC;
async function linkSound() {
  if (S.snd) return stopSound(); var st;
  if (!/Chrome\//.test(navigator.userAgent)) return toast('소리 연결은 크롬이나 엣지에서만 돼요', 6000);
  try { st = await navigator.mediaDevices.getDisplayMedia({ video: { displaySurface: 'browser', frameRate: { ideal: 1, max: 5 } }, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, suppressLocalAudioPlayback: S.sndQ = quiet() }, selfBrowserSurface: 'exclude', surfaceSwitching: 'include', systemAudio: 'exclude', monitorTypeSurfaces: 'exclude' }); } catch (e) { if (e && e.name !== 'NotAllowedError') toast('소리를 연결하지 못했어요. 다시 눌러 주세요'); return; }
  var a = st.getAudioTracks()[0], off = function () { st.getTracks().forEach(function (t) { t.onended = null; t.stop(); }); };
  if (!S.joined) return off();
  if (!a) { off(); return toast('소리가 빠졌어요. 다시 눌러 「탭」에서 고르고, 아래 「탭 오디오도 공유」를 켜 주세요', 9000); }
  S.snd = st; st.getTracks().forEach(function (t) { t.onended = stopSound; }); pushShot();
  try { sndC = new AudioContext(); var n = sndC.createAnalyser(), u = new Uint8Array(n.fftSize = 1024), at = 0; sndC.createMediaStreamSource(new MediaStream([a])).connect(n); sndC.resume();
    sndT = setInterval(function () { n.getByteTimeDomainData(u); if (u.some(function (x) { return Math.abs(x - 128) > 2; })) at = Date.now(); S.sndOn = Date.now() - at < 1500; paintSnd(); }, 300); } catch (e) {}
}
function stopSound() { if (!S.snd) return; clearInterval(sndT); if (sndC) sndC.close().catch(function () {}); sndC = null; S.sndOn = false; S.snd.getTracks().forEach(function (t) { t.onended = null; t.stop(); }); S.snd = null; pushShot(); }
function paintSnd() {
  var b = $('#bSnd'), w = $('#sndbar'); if (!b || !w) return; b.setAttribute('aria-pressed', !!S.snd); var n = S.snd ? '소리 끊기' : '소리 연결', m = S.shot && S.shot.getAudioTracks()[0] ? '지금은 공유한 화면의 소리가 나가고 있어요' : S.sndOn ? '학생에게 소리가 나가고 있어요' : '소리가 연결됐어요. 지금은 조용해요';
  if (b.lastChild.textContent !== n) b.lastChild.textContent = n; w.hidden = !S.snd; w.classList.toggle('on', !!S.sndOn); if ($('#sndT').textContent !== m) $('#sndT').textContent = m;
  var h = S.sndQ ? '울리지 않게 이 컴퓨터 스피커에서는 소리가 안 나요. 패드로 들어 주세요.' : '옆 탭에서 음원을 틀면 학생에게 들려요. 다른 탭으로 바꾸려면 끊고 다시 연결해 주세요.'; if (S.snd && $('#sndH').textContent !== h) $('#sndH').textContent = h;
}
function stopShare() { if (!S.shot) return; S.shot.getTracks().forEach(function (t) { t.onended = null; t.stop(); }); S.shot = null; pushShot(); }
function pushShot() { Object.values(S.peers).forEach(function (q) { if (q.pc && tx(q, 3)) { tx(q, 2).sender.replaceTrack(S.shot && S.shot.getVideoTracks()[0] || null).catch(function () {}); tx(q, 3).sender.replaceTrack(sndTrack()).catch(function () {}); } }); applyMe(); }
function addChat(n, x, me) { var m = $('#msgs'); if (!m) return; var w = document.createElement('p'); if (me) w.className = 'me'; else { var s = document.createElement('small'); s.textContent = n; w.append(s, document.createElement('br')); } w.append(String(x).slice(0, 500)); m.append(w); m.scrollTop = 1e9; if (!me && !S.chatOpen) { toast(n + ': ' + String(x).slice(0, 60)); $('#bChat').classList.add('off'); } }

/* ───────── 연결 상태 ───────── */
function paintWarn() {
  var n = $('#net'), w = $('#warn'); if (!n) return; var ps = Object.values(S.peers), bad = ps.filter(function (q) { return !q.live; }), t, k = false, msg = '';
  if (!ps.length) t = '기다리는 중'; else if (bad.some(function (q) { return q.was; })) { t = '다시 잇는 중'; k = true; msg = '잠깐 끊겼어요. 다시 잇고 있으니 그대로 계셔 주세요.'; }
  else if (bad.length) { t = '연결 중'; var long = bad.some(function (q) { return Date.now() - q.here > 25000 && q.inRoom; }); if (long) { k = true; msg = '이 인터넷에서는 연결이 안 되고 있어요. 와이파이를 끄고 휴대폰 데이터로 바꾸거나, 다른 와이파이로 해 보세요.'; } }
  else { t = S.q || '연결 좋음'; k = t !== '연결 좋음'; }
  $('em', n).textContent = t; n.classList.toggle('bad', k); w.hidden = !msg; if (w.textContent !== msg) w.textContent = msg;
}
async function stats() {
  var worst = 0; for (var q of Object.values(S.peers)) { if (!q.live || !q.pc) continue; var r = await q.pc.getStats(), pair, lost = 0, got = 0; r.forEach(function (x) { if (x.type === 'transport' && x.selectedCandidatePairId) pair = r.get(x.selectedCandidatePairId); if (x.type === 'inbound-rtp' && x.kind === 'audio') { lost += x.packetsLost || 0; got += x.packetsReceived || 0; } });
    if (!pair) r.forEach(function (x) { if (x.type === 'candidate-pair' && x.nominated && x.state === 'succeeded') pair = x; }); if (!pair) continue;
    var p = q.last && q.last.id === pair.id && q.last.pc === q.pc ? q.last : { sent: 0, recv: 0, lost: 0, got: 0 }; LOG.sent += pair.bytesSent - p.sent; LOG.recv += pair.bytesReceived - p.recv; var dl = lost - p.lost, dg = got - p.got, L = dl + dg > 20 ? Math.max(0, dl) / (dl + dg) : 0; q.last = { id: pair.id, pc: q.pc, sent: pair.bytesSent, recv: pair.bytesReceived, lost: lost, got: got };
    var lc = r.get(pair.localCandidateId), rc = r.get(pair.remoteCandidateId); if ((lc && lc.candidateType === 'relay') || (rc && rc.candidateType === 'relay')) LOG.relay = true; else LOG.direct = true;
    var ms = (pair.currentRoundTripTime || 0) * 1000; LOG.loss.push(L); LOG.rtt.push(ms); worst = Math.max(worst, L > .1 || ms > 500 ? 2 : L > .03 || ms > 250 ? 1 : 0); }
  S.q = ['연결 좋음', '연결 보통', '연결 약함'][worst]; paintWarn();
}

/* ───────── 끝 ───────── */
function finish(title) {
  setFull(false);
  if (!S.joined) return; S.joined = false; S.au.play = false; auEl.pause(); stats().catch(function () {}).then(function () {
    var min = (Date.now() - S.start) / 60000, avg = function (a) { return a.length ? a.reduce(function (x, y) { return x + y; }, 0) / a.length : 0; };
    if (S.chan) { S.chan.send({ type: 'broadcast', event: 'sig', payload: { from: ME.id, to: '*', k: 'bye' } }); sb.removeChannel(S.chan); }
    Object.keys(S.peers).forEach(dropPeer); clearInterval(sndT); [S.stream, S.shot, S.snd].forEach(function (s) { if (s) s.getTracks().forEach(function (t) { t.stop(); }); }); if (lock) lock.release().catch(function () {});
    var row = function (a, b) { return '<div><span>' + a + '</span><b>' + b + '</b></div>'; }, how = LOG.relay ? '중간에서 이어 줌' : LOG.direct ? '기기끼리 바로' : '연결 안 됨';
    app.innerHTML = '<div class="gate"><div><img class="logo" src="logo.png" alt="완벽한토익"><h1>' + title + '</h1><p>시험 결과예요. 이 화면을 사진으로 찍어 보내 주시면 어디를 고칠지 볼 수 있어요.</p><div class="sum">' + (NOTE ? row('책과 필기', S.noteOk ? '저장됨' : '마지막 조금은 저장 못 함') : '') + row('수업한 시간', min < 1 ? '1분 안 됨' : Math.round(min) + '분') + row('끊긴 횟수', LOG.drops + '번') + row('끊겨 있던 시간', Math.round(LOG.down / 1000) + '초') + row('소리 빠진 비율', (avg(LOG.loss) * 100).toFixed(1) + '%') + row('늦게 들리는 정도', Math.round(avg(LOG.rtt)) + 'ms') + row('쓴 데이터', Math.round((LOG.sent + LOG.recv) / 1048576) + 'MB') + row('연결 방식', how) + row('기기', device()) + '</div><button class="sub" id="ag">다시 들어가기</button>' + (LOBBY ? '<button class="sub" id="bk">수업방 목록으로</button>' : '') + '</div></div>'; if (LOBBY) $('#bk').onclick = toLobby;
    $('#ag').onclick = function () { location.reload(); };
  });
}
function device() { var u = navigator.userAgent, i = /iPad/.test(u) || (/Macintosh/.test(u) && navigator.maxTouchPoints > 1); var d = i ? '아이패드' : /iPhone/.test(u) ? '아이폰' : /Android/.test(u) ? '안드로이드' : /Mac/.test(u) ? '맥' : /Windows/.test(u) ? '윈도우' : '기타'; return d + ' ' + (/SamsungBrowser/.test(u) ? '삼성 인터넷' : /Edg/.test(u) ? '엣지' : /Chrome|CriOS/.test(u) ? '크롬' : /Safari/.test(u) ? '사파리' : /Firefox/.test(u) ? '파이어폭스' : ''); }

if (!window.RTCPeerConnection) app.innerHTML = '<div class="gate"><div><h1>이 브라우저에서는 열 수 없어요</h1><p>아이패드와 맥은 사파리, 갤럭시탭은 크롬, 윈도우는 크롬이나 엣지로 열어 주세요.</p></div></div>';
else if (ROOM.length >= 12) viewGate(); else start();
})();
