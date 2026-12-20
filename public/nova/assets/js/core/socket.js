/**
 * socket js
 *
 * @package Sngine
 * @author Zamblek
 */

// initialize socket global vars
var socket_client = null;
var socket_connected = false;
var socket_state_known = false;
var socket_handlers = [];
var socket_fallback_timer = null;


// socket on
function socket_on(event, handler) {
  socket_handlers.push([event, handler]);
  if (socket_client) {
    socket_client.on(event, handler);
  }
}


// socket state
function socket_state(connected) {
  clearTimeout(socket_fallback_timer);
  if (socket_state_known && socket_connected === connected) {
    return;
  }
  var reconnected = connected && socket_state_known;
  socket_connected = connected;
  socket_state_known = true;
  dlog(connected ? "✅ Socket Connected" : "🔁 Socket Unavailable, Using AJAX");
  $(document).trigger(connected ? 'socket:connected' : 'socket:disconnected', [reconnected]);
}


// init socket
function init_socket() {

  // use AJAX if socket is disabled or its client is missing
  if (!socket_enabled || typeof io === "undefined") {
    socket_state(false);
    return;
  }

  // init socket
  socket_client = io(socket_path, {
    path: '/socket.io',
    query: {
      jwt: getCookie('user_jwt')
    }
  });
  $.each(socket_handlers, function (i, handler) {
    socket_client.on(handler[0], handler[1]);
  });

  // use AJAX if no welcome after 5 seconds
  socket_fallback_timer = setTimeout(function () {
    socket_state(false);
  }, 5000);

  // [emit] ping
  setInterval(() => {
    if (socket_connected) {
      socket_client.emit('event_client_ping');
    }
  }, min_chat_heartbeat);

  // [listen] welcome
  socket_client.on('event_server_welcome', (data) => {
    dlog("🔄 Welcome:", data.message);
    socket_state(true);
  });

  // [listen] error
  socket_client.on('event_server_error', (data) => {
    if (socket_connected) {
      return;
    }
    /* handshake failed, retry later */
    socket_client.close();
    socket_state(false);
    setTimeout(() => {
      socket_client.connect();
    }, 30000);
  });

  // [listen] connect error
  socket_client.on('connect_error', () => {
    socket_state(false);
  });

  // [listen] disconnect
  socket_client.on('disconnect', (reason) => {
    socket_client.sendBuffer = [];
    socket_state(false);
    /* reconnect if the server closed the connection */
    if (reason === 'io server disconnect') {
      socket_client.connect();
    }
  });
}


$(function () {

  // init socket
  init_socket();

});
