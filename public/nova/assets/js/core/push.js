/**
 * push js
 *
 * @package Sngine
 * @author Zamblek
 */

/* push state */
var push_sdk_promise = null;
var push_storage_key = 'sngine_push';
var push_prompt_key = 'sngine_push_prompt';


// push supported
function push_supported() {
  return ('serviceWorker' in navigator) && ('PushManager' in window) && ('Notification' in window);
}


// push storage read
function push_storage_read(key) {
  try {
    return JSON.parse(window.localStorage.getItem(key)) || {};
  } catch (e) {
    return {};
  }
}


// push storage write
function push_storage_write(key, value) {
  try {
    if (value) {
      window.localStorage.setItem(key, JSON.stringify(value));
    } else {
      window.localStorage.removeItem(key);
    }
  } catch (e) { }
}


// push load script
function push_load_script(src) {
  return new Promise(function (resolve, reject) {
    var script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.onload = resolve;
    script.onerror = function () {
      reject(new Error('Firebase SDK failed to load'));
    };
    document.head.appendChild(script);
  });
}


// push messaging
function push_messaging() {
  if (!push_sdk_promise) {
    push_sdk_promise = push_load_script(firebase_push.sdk + 'firebase-app-compat.js').then(function () {
      return push_load_script(firebase_push.sdk + 'firebase-messaging-compat.js');
    }).then(function () {
      if (!firebase.apps.length) {
        firebase.initializeApp(firebase_push.config);
      }
      return firebase.messaging();
    }).catch(function (error) {
      push_sdk_promise = null;
      throw error;
    });
  }
  return push_sdk_promise;
}


// push token
function push_token() {
  return Promise.all([push_messaging(), navigator.serviceWorker.ready]).then(function (results) {
    return results[0].getToken({ vapidKey: firebase_push.vapid_key, serviceWorkerRegistration: results[1] });
  });
}


// push register
function push_register(token, welcome) {
  return new Promise(function (resolve, reject) {
    $.post(api['users/push_notifications'], { handle: 'firebase_register', token: token, app: 'web', welcome: (welcome) ? 1 : 0 }, function (response) {
      if (response && response.error) {
        reject(new Error(response.message));
        return;
      }
      push_storage_write(push_storage_key, { user: firebase_push.user_id, token: token, time: Date.now() });
      resolve(token);
    }, 'json').fail(function () {
      reject(new Error(__['There is something that went wrong!']));
    });
  });
}


// push subscribe
function push_subscribe(welcome) {
  if (!push_supported()) {
    return Promise.reject(new Error('unsupported'));
  }
  return Notification.requestPermission().then(function (permission) {
    if (permission !== 'granted') {
      throw new Error((permission === 'denied') ? 'denied' : 'default');
    }
    return push_token();
  }).then(function (token) {
    if (!token) {
      throw new Error(__['There is something that went wrong!']);
    }
    return push_register(token, welcome);
  });
}


// push unsubscribe
function push_unsubscribe() {
  var state = push_storage_read(push_storage_key);
  push_storage_write(push_storage_key, null);
  if (state.token) {
    $.post(api['users/push_notifications'], { handle: 'firebase_remove', token: state.token });
  }
  return push_messaging().then(function (messaging) {
    return messaging.deleteToken();
  }).catch(function () { });
}


// push subscribed
function push_subscribed() {
  var state = push_storage_read(push_storage_key);
  return push_supported() && Notification.permission === 'granted' && state.token && state.user == firebase_push.user_id;
}


// push sync
function push_sync() {
  if (!push_supported()) {
    return;
  }
  var state = push_storage_read(push_storage_key);
  if (Notification.permission === 'denied' && state.token) {
    push_unsubscribe();
    return;
  }
  if (Notification.permission !== 'granted' || !state.token) {
    return;
  }
  if (state.user != firebase_push.user_id) {
    push_storage_write(push_storage_key, null);
    return;
  }
  if (state.time && (Date.now() - state.time) < 86400000) {
    return;
  }
  push_token().then(function (token) {
    if (token) {
      push_register(token, false);
    }
  }).catch(function () { });
}


// push ios hint
function push_ios_hint() {
  var ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var standalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  return ios && !standalone;
}


// push prompt state
function push_prompt_state(state) {
  var prompt = $('.js_push-prompt');
  prompt.find('[data-push-state]').addClass('hidden');
  prompt.find('[data-push-state="' + state + '"]').removeClass('hidden');
  prompt.removeClass('hidden');
}


// push prompt hide
function push_prompt_hide() {
  $('.js_push-prompt').fadeOut(200, function () {
    $(this).addClass('hidden').removeAttr('style');
  });
}


// push settings state
function push_settings_state() {
  var toggle = $('.js_push-toggle');
  if (!toggle.length) {
    return;
  }
  var state = 'off';
  if (!push_supported()) {
    state = (push_ios_hint()) ? 'ios' : 'unsupported';
  } else if (Notification.permission === 'denied') {
    state = 'blocked';
  } else if (push_subscribed()) {
    state = 'on';
  }
  toggle.prop('checked', state === 'on').prop('disabled', ['unsupported', 'ios', 'blocked'].indexOf(state) > -1);
  $('.js_push-status').addClass('hidden').filter('[data-push-state="' + state + '"]').removeClass('hidden');
}


// Web-View bridge
window.sngineFirebaseToken = function (token, platform) {
  $.post(api['users/push_notifications'], { handle: 'firebase_register', token: token, app: 'webview', platform: (platform === 'ios') ? 'ios' : 'android' });
};
window.sngineFirebaseRemove = function (token) {
  $.post(api['users/push_notifications'], { handle: 'firebase_remove', token: token });
};


$(function () {

  /* sync this device */
  push_sync();

  /* prompt card */
  var prompt = $('.js_push-prompt');
  if (prompt.length) {
    var dismissed = push_storage_read(push_prompt_key);
    var dismissed_recently = dismissed.time && (Date.now() - dismissed.time) < 14 * 86400000;
    if (!dismissed_recently) {
      if (push_supported()) {
        if (Notification.permission === 'default') {
          push_prompt_state('ask');
        } else if (Notification.permission === 'granted' && !push_subscribed()) {
          push_prompt_state('ask');
        }
      } else if (push_ios_hint() && prompt.data('pwa')) {
        push_prompt_state('ios');
      }
    }
  }

  /* prompt enable */
  $('body').on('click', '.js_push-prompt-enable', function () {
    var _this = $(this);
    button_status(_this, "loading");
    push_subscribe(true).then(function () {
      button_status(_this, "reset");
      push_prompt_state('granted');
      setTimeout(push_prompt_hide, 6000);
    }).catch(function (error) {
      button_status(_this, "reset");
      if (error.message === 'denied') {
        push_prompt_state('blocked');
      } else if (error.message !== 'default') {
        show_error_modal(error.message);
      }
    });
  });

  /* prompt dismiss */
  $('body').on('click', '.js_push-prompt-dismiss', function () {
    push_storage_write(push_prompt_key, { time: Date.now() });
    push_prompt_hide();
  });

  /* prompt reload */
  $('body').on('click', '.js_push-prompt-reload', function () {
    window.location.reload();
  });

  /* settings toggle */
  push_settings_state();
  $('body').on('change', '.js_push-toggle', function () {
    var _this = $(this);
    _this.prop('disabled', true);
    var action = (_this.is(':checked')) ? push_subscribe(false) : push_unsubscribe();
    action.then(function () {
      window.location.reload();
    }).catch(function (error) {
      push_settings_state();
      if (['denied', 'default', 'unsupported'].indexOf(error.message) == -1) {
        show_error_modal(error.message);
      }
    });
  });

});
