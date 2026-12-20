/**
 * forums js
 *
 * @package Sngine
 * @author Zamblek
 */

// initialize API URLs
api['forums/delete'] = ajax_path + "forums/delete.php";
api['forums/thread'] = ajax_path + "forums/thread.php";
api['forums/react'] = ajax_path + "forums/react.php";
api['forums/reply'] = ajax_path + "forums/reply.php";
api['forums/live'] = ajax_path + "forums/live.php";


// initialize forums global vars
var forum_total = 0;
var forum_live_timer = null;
var forum_live_xhr = null;
var forum_live_queued = false;
var forum_reaction_timer = null;
var forum_live_interval = 15000;
var forum_scroll_offset = 110;


// forum thread
function forum_thread() {
  return $('.js_forum-thread');
}


// check if the thread end is on the current page
function forum_thread_at_end() {
  var thread = forum_thread();
  if (thread.data('sort') == 'newest') {
    return parseInt(thread.data('page'), 10) == 1;
  }
  return parseInt(thread.data('page'), 10) >= parseInt(thread.data('last-page'), 10);
}


// check if the socket is connected
function forum_socket_connected() {
  return (typeof socket_connected !== "undefined" && socket_connected);
}


// update forum thread counters
function forum_thread_counters(response) {
  var thread = forum_thread();
  if (response.total !== undefined) {
    forum_total = parseInt(response.total, 10);
    $('.js_forum-total').text(forum_total);
    $('.js_forum-scrubber-total').text(forum_total.toLocaleString());
    $('.js_forum-scrubber-handle').attr('aria-valuemax', forum_total);
  }
  if (response.last_page !== undefined) {
    thread.data('last-page', parseInt(response.last_page, 10));
  }
  if (response.posters !== undefined) {
    $('.js_forum-posters').text(response.posters);
  }
  $('.js_forum-scrubber-last').attr('href', thread.data('url') + '?sort=' + thread.data('sort') + '&page=' + thread.data('last-page') + '&post=' + forum_total);
}


// show new forum replies
function forum_new_replies(count) {
  var pill = $('.js_forum-new-replies');
  count = parseInt(count, 10) || 0;
  if (count == 0) {
    pill.prop('hidden', true);
    return;
  }
  var thread = forum_thread();
  var url = thread.data('url') + '?sort=' + thread.data('sort');
  if (thread.data('sort') != 'newest') {
    url += '&page=' + thread.data('last-page') + '&post=' + forum_total;
  }
  pill.attr('href', url).prop('hidden', false);
  pill.find('.js_forum-new-replies-count').text(count);
}


// reset forum reply quote
function forum_quote_reset() {
  var quote = $('.js_forum-reply-quote');
  quote.removeClass('flex').addClass('hidden');
  quote.prev('input').val('');
}


// scroll to forum post
function forum_scroll_to(post, smooth) {
  window.scrollTo({ top: post.offset().top - forum_scroll_offset + 10, behavior: (smooth) ? 'smooth' : 'auto' });
}


// insert forum replies
function forum_replies_insert(response, own) {
  var thread = forum_thread();
  if (!thread.length) {
    if (response.path) {
      window.location.href = response.path;
    }
    return;
  }
  /* insert the new replies */
  var rows = $('<div>').html(response.replies || '').children('.js_forum-post').filter(function () {
    return $('#reply-' + $(this).data('id')).length == 0;
  });
  if (rows.length) {
    if (thread.data('sort') == 'newest') {
      thread.children('.js_forum-post').slice(1).each(function () {
        $(this).attr('data-ord', parseInt($(this).attr('data-ord'), 10) + rows.length);
      });
      thread.children('.js_forum-post').first().after(rows.get().reverse());
    } else {
      thread.append(rows);
    }
    run_moment(rows);
  }
  /* update the last reply */
  var last_reply_id = Math.max(parseInt(thread.data('last-reply-id'), 10) || 0, parseInt(response.last_reply_id, 10) || 0);
  thread.data('last-reply-id', last_reply_id);
  $('.js_forum-reply-form input[name="last_reply_id"]').val(last_reply_id);
  /* update the counters */
  forum_thread_counters(response);
  forum_new_replies(response.count);
  /* reset the reply form */
  if (own) {
    if (typeof tinymce !== "undefined" && tinymce.get('forum-editor')) {
      tinymce.get('forum-editor').setContent('');
    }
    $('#forum-editor').val('');
    forum_quote_reset();
    var post = $('#reply-' + response.reply_id);
    if (post.length) {
      forum_scroll_to(post, true);
    }
    forum_socket_reply(response);
  }
}


// handle a posted forum reply on another page
function forum_reply_posted(response) {
  forum_socket_reply(response, function () {
    window.location.href = response.path;
  });
}


// notify the forum thread room
function forum_socket_reply(response, callback) {
  if (!forum_socket_connected()) {
    if (callback) callback();
    return;
  }
  var done = false;
  var finish = function () {
    if (done) return;
    done = true;
    if (callback) callback();
  };
  socket_client.emit('event_client_forum_reply', { thread_id: response.thread_id, reply_id: response.reply_id }, finish);
  setTimeout(finish, 1000);
}


// refresh forum thread
function forum_thread_refresh() {
  var thread = forum_thread();
  if (!thread.length) {
    return;
  }
  if (forum_live_xhr) {
    forum_live_queued = true;
    return;
  }
  var posts = {};
  thread.find('.js_forum-post').each(function () {
    posts[$(this).data('handle') + '-' + $(this).data('id')] = $(this).attr('data-signature') || '';
  });
  forum_live_xhr = $.post(api['forums/live'], { 'thread_id': thread.data('thread-id'), 'last_reply_id': thread.data('last-reply-id'), 'sort': thread.data('sort'), 'at_end': (forum_thread_at_end()) ? 1 : 0, 'posts': JSON.stringify(posts) }, function (response) {
    if (response.callback) {
      eval(response.callback);
    } else {
      forum_replies_insert(response);
      forum_reactions_update(response.reactions);
    }
  }, 'json')
    .always(function () {
      forum_live_xhr = null;
      if (forum_live_queued) {
        forum_live_queued = false;
        forum_thread_refresh();
      }
    });
}


// update forum reactions stats
function forum_reactions_update(reactions) {
  $.each(reactions || {}, function (key, update) {
    var parts = key.split('-');
    var post = forum_thread().find('.js_forum-post[data-handle="' + parts[0] + '"][data-id="' + parts[1] + '"]');
    if (!post.length) {
      return;
    }
    post.attr('data-signature', update.signature);
    reactions_stats_update(post.find('.js_forum-reactions-stats:first'), update.stats);
  });
}


// notify forum thread viewers about a reaction
function forum_socket_reaction(post, signature) {
  if (typeof signature !== 'undefined') {
    post.attr('data-signature', signature);
  }
  clearTimeout(forum_reaction_timer);
  forum_reaction_timer = setTimeout(function () {
    if (forum_socket_connected()) {
      socket_client.emit('event_client_forum_reaction', { thread_id: forum_thread().data('thread-id') });
    }
  }, 1000);
}


// start forum thread live updates
function forum_live_start() {
  if (forum_live_timer) {
    return;
  }
  forum_live_timer = setInterval(function () {
    if (!document.hidden) {
      forum_thread_refresh();
    }
  }, forum_live_interval);
}


// stop forum thread live updates
function forum_live_stop() {
  clearInterval(forum_live_timer);
  forum_live_timer = null;
}


// join forum thread room
function forum_socket_join() {
  if (forum_socket_connected()) {
    socket_client.emit('event_client_forum_join', { thread_id: forum_thread().data('thread-id') });
  }
}


// remove forum reply
function forum_reply_remove(id, response) {
  var thread = forum_thread();
  var post = $('#reply-' + id);
  if (!post.length) {
    return;
  }
  var index = parseInt(post.attr('data-index'), 10);
  var ord = parseInt(post.attr('data-ord'), 10);
  post.remove();
  /* renumber the posts */
  thread.children('.js_forum-post[data-handle="reply"]').each(function () {
    var _this = $(this);
    var post_index = parseInt(_this.attr('data-index'), 10);
    var post_ord = parseInt(_this.attr('data-ord'), 10);
    if (post_index > index) {
      _this.attr('data-index', post_index - 1);
      _this.find('.js_forum-index').first().text(post_index - 1);
    }
    if (post_ord > ord) {
      _this.attr('data-ord', post_ord - 1);
    }
  });
  /* go to the previous page if this page is empty */
  if (thread.children('.js_forum-post[data-handle="reply"]').length == 0 && parseInt(thread.data('page'), 10) > 1) {
    window.location.href = thread.data('url') + '?sort=' + thread.data('sort') + '&page=' + (parseInt(thread.data('page'), 10) - 1);
    return;
  }
  forum_thread_counters(response);
}


// update forum thread status
function forum_thread_status(status) {
  var states = {
    'pin': ['unpin', '.js_forum-pinned', true],
    'unpin': ['pin', '.js_forum-pinned', false],
    'lock': ['unlock', '.js_forum-locked, .js_forum-locked-notice', true],
    'unlock': ['lock', '.js_forum-locked, .js_forum-locked-notice', false]
  };
  if (!states[status]) {
    return;
  }
  $('.js_forum-thread-action[data-do="' + status + '"]').prop('hidden', true);
  $('.js_forum-thread-action[data-do="' + states[status][0] + '"]').prop('hidden', false);
  $(states[status][1]).prop('hidden', !states[status][2]);
}


// close forum reply editor
function forum_edit_close(form) {
  var textarea = form.find('.js_forum-edit-editor');
  if (typeof tinymce !== "undefined" && textarea.attr('id') && tinymce.get(textarea.attr('id'))) {
    tinymce.get(textarea.attr('id')).remove();
  }
  form.prev('.js_forum-post-content').prop('hidden', false);
  form.remove();
}


$(function () {

  // handle forum thread actions
  /* update forum thread [pin|unpin|lock|unlock] */
  $('body').on('click', '.js_forum-thread-action', function () {
    var id = $(this).data('id');
    var _do = $(this).data('do');
    $.post(api['forums/thread'] + '?do=' + _do + '&id=' + id, function (response) {
      /* check the response */
      if (response.callback) {
        eval(response.callback);
      } else if (response.error) {
        show_error_modal(response.message);
      } else {
        forum_thread_status(response.status);
      }
    }, 'json')
      .fail(function () {
        show_error_modal();
      });
  });
  /* delete forum [thread|reply] */
  $('body').on('click', '.js_delete-forum', function () {
    var id = $(this).data('id');
    var handle = $(this).data('handle');
    confirm(__['Delete'], __['Are you sure you want to delete this?'], function () {
      $.post(api['forums/delete'], { 'id': id, 'handle': handle }, function (response) {
        /* check the response */
        if (response.callback) {
          eval(response.callback);
        } else {
          modal_close();
          forum_reply_remove(id, response);
        }
      }, 'json')
        .fail(function () {
          show_error_modal();
        });
    });
  });
  /* reply to forum reply */
  $('body').on('click', '.js_forum-reply-to', function () {
    var quote = $('.js_forum-reply-quote');
    var id = $(this).data('id');
    if (id) {
      quote.find('.js_forum-reply-quote-picture').attr('src', $(this).data('picture'));
      quote.find('.js_forum-reply-quote-name').text($(this).data('name'));
      quote.find('.js_forum-reply-quote-text').text($(this).data('text'));
      quote.removeClass('hidden').addClass('flex');
      quote.prev('input').val(id);
    } else {
      forum_quote_reset();
    }
  });
  $('body').on('click', '.js_forum-reply-cancel', function () {
    forum_quote_reset();
  });
  /* edit forum reply */
  $('body').on('click', '.js_forum-edit', function (e) {
    if (typeof tinymce === "undefined" || typeof tinymce_editor_options !== "function") {
      return;
    }
    e.preventDefault();
    var id = $(this).data('id');
    var post = $('#reply-' + id);
    if (post.find('.js_forum-edit-form').length > 0) {
      return;
    }
    $.post(api['forums/reply'] + '?do=get&id=' + id, function (response) {
      /* check the response */
      if (response.callback) {
        eval(response.callback);
        return;
      }
      var content = post.find('.js_forum-post-content').first();
      var form = $(render_template('#forum-edit-reply', { 'id': id }));
      var textarea = form.find('.js_forum-edit-editor');
      textarea.attr('id', 'forum-edit-' + id).val(response.text);
      content.prop('hidden', true).after(form);
      var options = tinymce_editor_options();
      delete options.selector;
      options.target = textarea[0];
      tinymce.init(options);
    }, 'json')
      .fail(function () {
        show_error_modal();
      });
  });
  $('body').on('click', '.js_forum-edit-cancel', function () {
    forum_edit_close($(this).closest('.js_forum-edit-form'));
  });
  $('body').on('submit', '.js_forum-edit-form', function (e) {
    e.preventDefault();
    var form = $(this);
    var id = form.data('id');
    var submit = form.find('button[type="submit"]');
    var error = form.find('.alert.alert-danger');
    if (typeof tinymce !== "undefined") {
      tinymce.triggerSave();
    }
    button_status(submit, "loading");
    $.post(api['forums/reply'] + '?do=edit&id=' + id, { 'text': form.find('.js_forum-edit-editor').val(), 'sort': forum_thread().data('sort'), 'inline': 1 }, function (response) {
      button_status(submit, "reset");
      /* check the response */
      if (response.error) {
        error.html(response.message).slideDown();
        return;
      }
      if (response.callback) {
        eval(response.callback);
        return;
      }
      var row = $('<div>').html(response.reply).children('.js_forum-post');
      forum_edit_close(form);
      $('#reply-' + id).replaceWith(row);
      run_moment(row);
    }, 'json')
      .fail(function () {
        button_status(submit, "reset");
        error.html(__['There is something that went wrong!']).slideDown();
      });
  });
  /* go to forum reply */
  $('body').on('click', 'a[href*="reply="]', function (e) {
    var match = this.href.match(/[?&]reply=(\d+)/);
    if (!match) {
      return;
    }
    var post = $('#reply-' + match[1]).filter(':visible');
    if (post.length > 0) {
      e.preventDefault();
      forum_scroll_to(post, true);
    }
  });


  // handle forum thread live updates
  if (forum_thread().length > 0) {
    forum_total = parseInt($('.js_forum-scrubber').data('total'), 10) || 0;
    /* socket */
    if (typeof socket_on === "function") {
      socket_on('event_server_forum_reply', function (data) {
        if (data && data.thread_id == forum_thread().data('thread-id')) {
          forum_thread_refresh();
        }
      });
      socket_on('event_server_forum_reaction', function (data) {
        if (data && data.thread_id == forum_thread().data('thread-id')) {
          forum_thread_refresh();
        }
      });
      $(document).on('socket:connected', function () {
        forum_live_stop();
        forum_socket_join();
        forum_thread_refresh();
      });
      $(document).on('socket:disconnected', function () {
        forum_live_start();
      });
    }
    /* AJAX */
    if (forum_socket_connected()) {
      forum_socket_join();
    } else {
      forum_live_start();
    }
    $(document).on('visibilitychange', function () {
      if (!document.hidden && !forum_socket_connected()) {
        forum_thread_refresh();
      }
    });
  }


  // handle forum thread scrubber
  if ($('.js_forum-scrubber').length > 0) {
    var scrubber = $('.js_forum-scrubber');
    var scrubber_track = scrubber.find('.js_forum-scrubber-track');
    var scrubber_handle = scrubber.find('.js_forum-scrubber-handle');
    var scrubber_per_page = parseInt(scrubber.data('per-page'), 10);
    var scrubber_ord = 1;
    var scrubber_dragging = false;
    var scrubber_ticking = false;
    /* render the handle */
    var scrubber_render = function (ord) {
      ord = Math.min(Math.max(ord, 1), forum_total);
      scrubber_ord = ord;
      var range = scrubber_track.height() - scrubber_handle.outerHeight();
      var position = (forum_total > 1) ? (ord - 1) / (forum_total - 1) * range : 0;
      var index = (scrubber.data('sort') == 'newest' && ord > 1) ? forum_total - ord + 2 : ord;
      var post = $('.js_forum-post[data-ord="' + ord + '"]');
      var date = '';
      if (post.length > 0) {
        date = moment(post.data('time'), ["YYYY-MM-DD HH:mm:ss", "YYYY-MM-DD H:mm:ss", moment.ISO_8601]).add({ minutes: moment().utcOffset() }).locale($('html').data('lang') || 'en-us').format("MMMM YYYY");
      }
      scrubber_handle.css('top', position + 'px').attr('aria-valuenow', index);
      scrubber.find('.js_forum-scrubber-index').text(index);
      scrubber.find('.js_forum-scrubber-date').text(date);
    };
    /* get the ord from the pointer */
    var scrubber_pointer_ord = function (e) {
      var range = scrubber_track.height() - scrubber_handle.outerHeight();
      var position = e.clientY - scrubber_track[0].getBoundingClientRect().top - scrubber_handle.outerHeight() / 2;
      position = Math.min(Math.max(position, 0), range);
      return (range > 0) ? Math.round(position / range * (forum_total - 1)) + 1 : 1;
    };
    /* go to the post */
    var scrubber_go = function (ord) {
      var post = $('.js_forum-post[data-ord="' + ord + '"]').filter(':visible');
      if (post.length > 0) {
        forum_scroll_to(post, true);
      } else {
        var page = Math.max(1, Math.ceil((ord - 1) / scrubber_per_page));
        window.location = scrubber.data('url') + '?sort=' + scrubber.data('sort') + '&page=' + page + '&post=' + ord;
      }
    };
    /* sync the handle with the scroll */
    var scrubber_sync = function () {
      scrubber_ticking = false;
      if (scrubber_dragging) return;
      var ord = null;
      $('.js_forum-post').filter(':visible').each(function () {
        if (ord === null || this.getBoundingClientRect().top <= window.innerHeight / 2) {
          ord = parseInt($(this).attr('data-ord'), 10);
        }
      });
      if (ord !== null) {
        scrubber_render(ord);
      }
    };
    $(window).on('scroll resize', function () {
      if (!scrubber_ticking) {
        scrubber_ticking = true;
        window.requestAnimationFrame(scrubber_sync);
      }
    });
    /* drag the handle */
    scrubber_track.on('pointerdown', function (e) {
      e.preventDefault();
      scrubber_dragging = true;
      this.setPointerCapture(e.originalEvent.pointerId);
      scrubber_render(scrubber_pointer_ord(e));
    });
    scrubber_track.on('pointermove', function (e) {
      if (!scrubber_dragging) return;
      scrubber_render(scrubber_pointer_ord(e));
    });
    scrubber_track.on('pointerup pointercancel', function (e) {
      if (!scrubber_dragging) return;
      scrubber_dragging = false;
      if (e.type == 'pointerup') {
        scrubber_go(scrubber_ord);
      } else {
        scrubber_sync();
      }
    });
    /* move the handle with the keyboard */
    scrubber_handle.on('keydown', function (e) {
      if (e.key == 'ArrowUp' || e.key == 'ArrowDown') {
        e.preventDefault();
        scrubber_go(Math.min(Math.max(scrubber_ord + ((e.key == 'ArrowDown') ? 1 : -1), 1), forum_total));
      }
    });
    /* open the requested post */
    var scrubber_post = parseInt(new URLSearchParams(window.location.search).get('post'), 10);
    if (scrubber_post && !window.location.hash) {
      var scrubber_target = $('.js_forum-post[data-ord="' + scrubber_post + '"]').filter(':visible');
      if (scrubber_target.length > 0) {
        forum_scroll_to(scrubber_target, false);
      }
    }
    scrubber_sync();
  }

});
