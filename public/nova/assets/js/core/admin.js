/**
 * admin js
 * 
 * @package Sngine
 * @author Zamblek
 */

// initialize API URLs
api['admin/delete'] = ajax_path + "admin/delete.php";
api['admin/bulk'] = ajax_path + "admin/bulk.php";
api['admin/test'] = ajax_path + "admin/test.php";
api['admin/users'] = ajax_path + "admin/users.php";
api['admin/posts'] = ajax_path + "admin/posts.php";
api['admin/ads_campaigns'] = ajax_path + "admin/ads_campaigns.php";
api['admin/verify'] = ajax_path + "admin/verify.php";
api['admin/bank'] = ajax_path + "admin/bank.php";
api['admin/withdraw'] = ajax_path + "admin/withdraw.php";
api['admin/tagify'] = ajax_path + "admin/tagify.php";
api['admin/reset'] = ajax_path + "admin/reset.php";
api['admin/license'] = ajax_path + "admin/license.php";
api['admin/updates'] = ajax_path + "admin/updates.php";
api['admin/themes'] = ajax_path + "admin/themes.php";


// tagify_ajax
function tagify_ajax(selector) {
  $(selector).each(function () {
    const element = this;
    const handle = $(element).data('handle');
    if (element.nodeName !== "TAGS" && !element.__tagify) {
      const tagify = new Tagify(element, {
        id: guid(),
        duplicates: false,
        addTagOnBlur: false,
      }).on("input", function (e) {
        const tagName = e.detail.value;
        $.post(api['admin/tagify'], { query: tagName, handle: handle }, function (response) {
          /* check the response */
          if (response.callback) {
            eval(response.callback);
          } else {
            if (response.list !== undefined) {
              tagify.settings.whitelist = JSON.parse(response.list);
              tagify.dropdown.show.call(tagify, tagName);
            }
          }
        }, 'json')
          .fail(function () {
            show_error_modal();
          });
      });
    }
  });
}


// admin_tabs_scroll
function admin_tabs_scroll() {
  $('.admin-settings-nav, .admin-form-tabs').each(function () {
    var nav = this;
    if (nav.scrollWidth <= nav.clientWidth + 1) return;
    var active = $(nav).find('.tab.tab-active, .tab.active, .tab[aria-selected="true"], .tab[aria-current="page"]').get(0);
    if (!active) return;
    var style = getComputedStyle(nav);
    var rtl = style.direction === 'rtl';
    var nav_rect = nav.getBoundingClientRect();
    var tab_rect = active.getBoundingClientRect();
    nav.scrollLeft += (rtl) ? (tab_rect.right - nav_rect.right + (parseFloat(style.paddingRight) || 0)) : (tab_rect.left - nav_rect.left - (parseFloat(style.paddingLeft) || 0));
  });
}


$(function () {

  // tagify
  tagify_ajax('.js_tagify-ajax');


  // tabs
  admin_tabs_scroll();


  // scrollbars
  var scrollbar_timers = new WeakMap();
  document.addEventListener('scroll', function (event) {
    var element = event.target;
    if (!element.classList || !element.matches('.admin-settings-nav, .admin-form-tabs, .admin-list-table-wrap, .overflow-x-auto')) return;
    element.classList.add('is-scrolling');
    clearTimeout(scrollbar_timers.get(element));
    scrollbar_timers.set(element, setTimeout(function () {
      element.classList.remove('is-scrolling');
    }, 800));
  }, true);


  // tree rows
  $('body').on('click', '.js_tree-toggle', function () {
    var row = $(this).closest('tr');
    var depth = parseInt(row.attr('data-tree-depth'), 10);
    var expanded = $(this).attr('aria-expanded') !== 'true';
    var collapsed_depth = null;
    $(this).attr('aria-expanded', expanded ? 'true' : 'false');
    row.nextAll('tr').each(function () {
      var child = $(this);
      var child_depth = parseInt(child.attr('data-tree-depth'), 10);
      if (!(child_depth > depth)) return false;
      /* keep rows under a collapsed child hidden */
      if (collapsed_depth !== null && child_depth > collapsed_depth) return;
      collapsed_depth = null;
      child.toggleClass('hidden', !expanded);
      if (expanded && child.find('.js_tree-toggle').attr('aria-expanded') === 'false') {
        collapsed_depth = child_depth;
      }
    });
  });


  // file drop
  function file_drop_accepted(file, accept) {
    if (!accept) return true;
    var name = file.name.toLowerCase();
    var type = (file.type || '').toLowerCase();
    return accept.toLowerCase().split(',').some(function (item) {
      item = item.trim();
      if (!item) return false;
      if (item.charAt(0) == '.') return name.slice(-item.length) == item;
      if (item.slice(-2) == '/*') return type.indexOf(item.slice(0, -1)) === 0;
      return type == item;
    });
  }
  function file_drop_size(bytes) {
    var units = ['B', 'KB', 'MB', 'GB'];
    var i = 0;
    while (bytes >= 1024 && i < units.length - 1) {
      bytes /= 1024;
      i++;
    }
    return (i ? bytes.toFixed(1) : bytes) + ' ' + units[i];
  }
  $('body').on('change', '.js_file-drop-input', function () {
    var wrapper = $(this).closest('.js_file-drop');
    var file = this.files && this.files[0];
    if (file && !file_drop_accepted(file, this.accept)) {
      this.value = '';
      file = null;
      modal('#modal-message', { title: __['Error'], message: __['The file type is not valid or not supported'] });
    }
    if (!file) {
      wrapper.removeAttr('data-filled');
      return;
    }
    wrapper.find('.js_file-drop-name').text(file.name).attr('title', file.name);
    wrapper.find('.js_file-drop-size').text(file_drop_size(file.size));
    wrapper.attr('data-filled', '');
  });
  $('body').on('dragenter dragover', '.js_file-drop-zone', function (e) {
    e.preventDefault();
    $(this).attr('data-dragover', '');
  });
  $('body').on('dragleave', '.js_file-drop-zone', function (e) {
    if (this.contains(e.originalEvent.relatedTarget)) return;
    $(this).removeAttr('data-dragover');
  });
  $('body').on('drop', '.js_file-drop-zone', function (e) {
    e.preventDefault();
    $(this).removeAttr('data-dragover');
    var files = e.originalEvent.dataTransfer.files;
    if (!files.length) return;
    var input = $(this).find('.js_file-drop-input')[0];
    var transfer = new DataTransfer();
    transfer.items.add(files[0]);
    input.files = transfer.files;
    $(input).trigger('change');
  });
  $('body').on('click', '.js_file-drop-remove', function () {
    var wrapper = $(this).closest('.js_file-drop');
    wrapper.find('.js_file-drop-input').val('').trigger('change').trigger('focus');
  });


  // colorpicker
  $('body').on('change', '.js_colorpicker input[type="text"]', function () {
    $(this).next().val($(this).val());
  });
  $('body').on('change', '.js_colorpicker input[type="color"]', function () {
    $(this).prev().val($(this).val());
  });


  // admin deleter
  $('body').on('click', '.js_admin-deleter', function () {
    var handle = $(this).data('handle');
    var id = $(this).data('id');
    var node = $(this).data('node');
    var redirect_url = $(this).data("redirect");
    var message = $(this).data('delete-message') || __['Are you sure you want to delete this?'];
    var title = $(this).data('confirm-title') || __['Delete'];
    var password_check = !!$(this).data('password');
    var danger = !!$(this).data('danger');
    confirm(title, message, function () {
      var data = { 'handle': handle, 'id': id, 'node': node };
      if (password_check) data['password_check'] = $('#modal-password-check').val();
      $.post(api['admin/delete'], data, function (response) {
        /* check the response */
        if (response.callback) {
          eval(response.callback);
        } else {
          if (redirect_url !== undefined) {
            window.location = redirect_url;
          } else {
            window.location.reload();
          }
        }
      }, 'json')
        .fail(function () {
          show_error_modal();
        });
    }, password_check, danger);
  });


  // admin bulk actions
  function admin_bulk_status(scope) {
    var items = scope.find('.js_admin-bulk-item');
    var checked = items.filter(':checked').length;
    scope.find('.js_admin-bulk-all').prop('checked', checked > 0 && checked == items.length).prop('indeterminate', checked > 0 && checked < items.length);
    scope.find('.js_admin-bulk-apply').prop('disabled', checked == 0 || !scope.find('.js_admin-bulk-action').val());
  }
  $('body').on('change', '.js_admin-bulk-all', function () {
    var scope = $(this).closest('.js_admin-bulk');
    scope.find('.js_admin-bulk-item').prop('checked', this.checked);
    admin_bulk_status(scope);
  });
  $('body').on('change', '.js_admin-bulk-item, .js_admin-bulk-action', function () {
    admin_bulk_status($(this).closest('.js_admin-bulk'));
  });
  $('body').on('click', '.js_admin-bulk-apply', function () {
    var scope = $(this).closest('.js_admin-bulk');
    var option = scope.find('.js_admin-bulk-action option:selected');
    var action = option.val();
    var ids = scope.find('.js_admin-bulk-item:checked').map(function () {
      return this.value;
    }).get();
    if (!action || !ids.length) return;
    var title = option.data('confirm-title') || option.text().trim();
    var message = option.data('confirm-message') || __['Are you sure you want to do this?'];
    var url = (scope.data('url')) ? ajax_path + scope.data('url') : api['admin/bulk'];
    confirm(title, message, function () {
      $.post(url, { 'handle': scope.data('handle'), 'action': action, 'ids': ids }, function (response) {
        /* check the response */
        if (response.error) {
          show_error_modal(response.message);
        } else if (response.callback) {
          eval(response.callback);
        } else {
          window.location.reload();
        }
      }, 'json')
        .fail(function () {
          show_error_modal();
        });
    }, false, option.data('danger') !== undefined);
  });


  // theme path check
  $('body').on('click', '.js_check-theme-path', function () {
    var _this = $(this);
    var _parent = _this.closest('.admin-settings-panel');
    if (!_parent.length) {
      _parent = _this.parents('form');
    }
    var error = _parent.find('.alert.alert-danger');
    var success = _parent.find('.alert.alert-success');
    var name = _parent.find('[name="name"]').val();
    /* button loading */
    button_status(_this, "loading");
    $.post(api['admin/themes'] + "?do=check", { 'name': name }, function (response) {
      /* button reset */
      button_status(_this, "reset");
      /* handle response */
      if (response.error) {
        if (success.is(":visible")) success.hide();
        error.html(response.message).slideDown();
      } else if (response.success) {
        if (error.is(":visible")) error.hide();
        success.html(response.message).slideDown();
      } else {
        eval(response.callback);
      }
    }, 'json')
      .fail(function () {
        /* button reset */
        button_status(_this, "reset");
        /* handle error */
        if (success.is(":visible")) success.hide();
        error.html(__['There is something that went wrong!']).slideDown();
      });
  });


  // theme bottom bar
  if (typeof Sortable === 'function') {
    $('.js_bottom-bar-list').each(function () {
      var shown = $(this).hasClass('js_bottom-bar-shown');
      Sortable.create(this, {
        group: {
          name: 'bottom-bar',
          put: function (to) {
            return !shown || to.el.children.length < 5;
          },
          pull: function (to, from, item) {
            return !(shown && $(item).data('key') == 'menu');
          }
        },
        animation: 150
      });
    });
  }


  // theme sidebar
  if (typeof Sortable === 'function') {
    $('.js_sidebar-list').each(function () {
      Sortable.create(this, {
        group: $(this).data('group') || 'sidebar',
        animation: 150,
        onAdd: function (event) {
          $(event.item).find('input').attr('name', $(event.to).data('name'));
        }
      });
    });
  }


  // social links
  if (typeof Sortable === 'function') {
    $('.js_social-links-list').each(function () {
      Sortable.create(this, {
        group: 'social-links',
        animation: 150,
        onAdd: function (event) {
          $(event.item).find('input').prop('disabled', !$(event.to).data('shown'));
        }
      });
    });
  }
  $('body').on('click', '.js_admin-social-link', function () {
    modal('#admin-social-link', { 'id': $(this).data('id'), 'title': $(this).data('title'), 'image': $(this).data('image'), 'image_url': $(this).data('image-url'), 'is_default': $(this).data('default') == '1' });
  });


  // theme landing pages
  $('body').on('click', '.js_add-theme-landing', function () {
    var index = Date.now();
    var html = $('#theme-landing-row-template').html().replace(/__INDEX__/g, index);
    $('.js_theme-landings').append(html);
  });
  $('body').on('click', '.js_remove-theme-landing', function () {
    var row = $(this).closest('.js_theme-landing-row');
    var option = $('.js_theme-landing-option[data-landing-index="' + row.data('landing-index') + '"]');
    var was_active = option.find('input[name="landing"]').is(':checked');
    option.remove();
    row.remove();
    if (was_active) {
      $('.js_theme-landing-option[data-default="1"] input[name="landing"]').prop('checked', true);
    }
  });
  $('body').on('change', '.js_theme-landing-option input[name="landing"]', function () {
    var index = $(this).closest('.js_theme-landing-option').data('landing-index');
    $('.js_theme-landing-badge').addClass('hidden');
    $('.js_theme-landing-row[data-landing-index="' + index + '"]').find('.js_theme-landing-badge').removeClass('hidden');
  });
  $('body').on('input', '.js_theme-landing-slug', function () {
    var row = $(this).closest('.js_theme-landing-row');
    var slug = $(this).val();
    var option = $('.js_theme-landing-option[data-landing-index="' + row.data('landing-index') + '"]');
    option.find('input[name="landing"]').val(slug);
  });
  var theme_landing_thumb_set = function (carousel, mode) {
    carousel.attr('data-thumb-mode', mode);
    carousel.find('.js_theme-landing-thumb-mode').attr('aria-label', mode === 'dark' ? __['Day Mode'] : __['Night Mode']);
  };
  $('body').on('click', '.js_theme-landing-thumb-mode', function (e) {
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    var carousel = $(this).closest('.js_theme-landing-thumbs');
    var next = carousel.attr('data-thumb-mode') === 'dark' ? 'light' : 'dark';
    theme_landing_thumb_set(carousel, next);
  });
  $('body').on('click', '.js_theme-mode', function () {
    var is_night = (document.documentElement.getAttribute('data-theme') || '').endsWith('-dark');
    $('.js_theme-landing-thumbs').each(function () {
      theme_landing_thumb_set($(this), is_night ? 'dark' : 'light');
    });
  });


  // offset pad
  function offset_pad_set(pad, x, y) {
    x = Math.min(100, Math.max(0, Math.round(x))) || 0;
    y = Math.min(100, Math.max(0, Math.round(y))) || 0;
    pad.find('.js_offset-pad-x-input').val(x);
    pad.find('.js_offset-pad-y-input').val(y);
    pad.find('.js_offset-pad-x').text(x);
    pad.find('.js_offset-pad-y').text(y);
    pad.find('.js_offset-pad-thumb').css({
      left: x + '%',
      top: y + '%',
      transform: 'translate(-' + x + '%, -' + y + '%)'
    });
  }
  function offset_pad_pointer(pad, event) {
    var area = pad.find('.js_offset-pad-area')[0];
    var thumb = pad.find('.js_offset-pad-thumb')[0];
    var rect = area.getBoundingClientRect();
    var space_x = area.clientWidth - thumb.offsetWidth;
    var space_y = area.clientHeight - thumb.offsetHeight;
    var left = event.clientX - rect.left - area.clientLeft - thumb.offsetWidth / 2;
    var top = event.clientY - rect.top - area.clientTop - thumb.offsetHeight / 2;
    offset_pad_set(pad, left / space_x * 100, top / space_y * 100);
  }
  $('body').on('pointerdown', '.js_offset-pad-area', function (e) {
    this.setPointerCapture(e.originalEvent.pointerId);
    $(this).data('dragging', true).trigger('focus');
    offset_pad_pointer($(this).closest('.js_offset-pad'), e.originalEvent);
  });
  $('body').on('pointermove', '.js_offset-pad-area', function (e) {
    if (!$(this).data('dragging')) return;
    offset_pad_pointer($(this).closest('.js_offset-pad'), e.originalEvent);
  });
  $('body').on('pointerup pointercancel', '.js_offset-pad-area', function () {
    $(this).data('dragging', false);
  });
  $('body').on('keydown', '.js_offset-pad-area', function (e) {
    var pad = $(this).closest('.js_offset-pad');
    var x = parseInt(pad.find('.js_offset-pad-x-input').val(), 10) || 0;
    var y = parseInt(pad.find('.js_offset-pad-y-input').val(), 10) || 0;
    var moves = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (!moves[e.key]) return;
    e.preventDefault();
    var step = (e.shiftKey) ? 10 : 1;
    offset_pad_set(pad, x + moves[e.key][0] * step, y + moves[e.key][1] * step);
  });
  $('body').on('click', '.js_offset-pad-reset', function () {
    var pad = $(this).closest('.js_offset-pad');
    offset_pad_set(pad, parseInt(pad.data('default-x'), 10), parseInt(pad.data('default-y'), 10));
  });


  // admin tester
  $('body').on('click', '.js_admin-tester', function () {
    var _this = $(this);
    var _parent = _this.parents('form');
    var error = _parent.find('.alert.alert-danger');
    var success = _parent.find('.alert.alert-success');
    var handle = _this.data('handle');
    /* confirm first */
    if (_this.data('confirm-title') && !_this.data('confirmed')) {
      confirm(_this.data('confirm-title'), _this.data('confirm-message') || __['Are you sure you want to do this?'], function () {
        modal_close();
        _this.data('confirmed', true).trigger('click').removeData('confirmed');
      });
      return;
    }
    /* button loading */
    button_status(_this, "loading");
    $.post(api['admin/test'], { 'handle': handle }, function (response) {
      /* button reset */
      button_status(_this, "reset");
      /* handle response */
      if (response.error) {
        if (success.is(":visible")) success.hide(); /* hide previous alert */
        error.html(response.message).slideDown();
      } else if (response.success) {
        if (error.is(":visible")) error.hide(); /* hide previous alert */
        success.html(response.message).slideDown();
      } else {
        eval(response.callback);
      }
    }, 'json')
      .fail(function () {
        /* button reset */
        button_status(_this, "reset");
        /* handle error */
        if (success.is(":visible")) success.hide(); /* hide previous alert */
        error.html(__['There is something that went wrong!']).slideDown();
      });
  });


  // license: verify and enable monetization module
  $('body').on('click', '.js_admin-license-enable', function (e) {
    e.preventDefault();
    var _this = $(this);
    if (_this.prop('disabled') || _this.data('loading')) {
      return;
    }
    _this.data('loading', true);
    button_status(_this, "loading");
    $.post(api['admin/license'], { 'do': 'enable' }, function (response) {
      button_status(_this, "reset");
      _this.data('loading', false);
      if (response.error) {
        show_error_modal(response.message);
      } else if (response.callback) {
        eval(response.callback);
      } else {
        window.location.reload();
      }
    }, 'json')
      .fail(function () {
        button_status(_this, "reset");
        _this.data('loading', false);
        show_error_modal();
      });
  });


  // update center
  var updates_running = false;
  var updates_failures = 0;
  function updates_render(job) {
    var panel = $('.js_updates-run');
    if (!job || !panel.length) {
      return;
    }
    panel.removeClass('hidden').attr('data-status', job.status);
    panel.find('.js_updates-label').text(job.label);
    panel.find('.js_updates-percent').text(job.progress);
    panel.find('.js_updates-progress').css('width', job.progress + '%').parent().attr('aria-valuenow', job.progress);
    panel.find('.js_updates-log').empty().append($.map(job.log, function (line) {
      return $('<li>').text(line);
    }));
    panel.find('.js_updates-error').toggle(!!(job.error && job.status == 'failed')).text(job.error || '');
    panel.find('.js_updates-retry').toggleClass('hidden', job.status != 'failed');
    panel.find('.js_updates-restore').toggleClass('hidden', !job.restorable);
    panel.find('.js_updates-cancel').first().toggleClass('hidden', !job.cancelable);
    panel.find('.js_updates-cancel').last().toggleClass('hidden', job.status != 'done' && job.status != 'restored');
    $('.js_updates-start, .js_updates-database').prop('disabled', !job.finished);
  }
  function updates_confetti() {
    var panel = $('.js_updates-run');
    if (!panel.length || !document.body.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return;
    }
    var rect = panel[0].getBoundingClientRect();
    var colors = ['#5e72e4', '#825ee4', '#2dce89', '#fb6340', '#ffd600', '#11cdef', '#f5365c'];
    var box = $('<div aria-hidden="true"></div>').css({ 'position': 'fixed', 'inset': 0, 'overflow': 'hidden', 'pointer-events': 'none', 'z-index': 9999 }).appendTo('body');
    for (var i = 0; i < 120; i++) {
      var angle = Math.random() * Math.PI * 2;
      var distance = 40 + Math.random() * 300;
      var scale = 0.6 + Math.random() * 0.9;
      var piece = $('<i></i>').css({
        'position': 'absolute',
        'left': rect.left + rect.width / 2,
        'top': rect.top + rect.height / 2,
        'width': 7 * scale,
        'height': 13 * scale,
        'background': colors[i % colors.length],
        'border-radius': (i % 3 === 0) ? '50%' : '1px',
        'opacity': 0
      }).appendTo(box);
      piece[0].animate([
        { transform: 'translate(-50%, -50%) rotate(0deg) scale(.35)', opacity: 1 },
        { transform: 'translate(calc(-50% + ' + Math.round(Math.cos(angle) * distance) + 'px), calc(-50% + ' + Math.round(Math.sin(angle) * distance) + 'px)) rotate(' + Math.round(Math.random() * 900 - 450) + 'deg) scale(1)', opacity: 0 }
      ], { duration: 2400 + Math.random() * 1600, delay: Math.random() * 100, easing: 'cubic-bezier(.2, .6, .3, 1)', fill: 'forwards' });
    }
    setTimeout(function () {
      box.remove();
    }, 4200);
  }
  function updates_run() {
    updates_running = true;
    $.post(api['admin/updates'], { 'do': 'step' }, function (response) {
      updates_failures = 0;
      if (response.error) {
        updates_running = false;
        show_error_modal(response.message);
        return;
      }
      updates_render(response.job);
      if (response.job && (response.job.status == 'running' || response.job.status == 'restoring')) {
        setTimeout(updates_run, 300);
        return;
      }
      updates_running = false;
      if (response.job && (response.job.status == 'done' || response.job.status == 'restored')) {
        if (response.job.status == 'done') {
          updates_confetti();
        }
        setTimeout(function () {
          window.location.reload();
        }, (response.job.status == 'done') ? 4000 : 1500);
      }
    }, 'json')
      .fail(function () {
        /* the files may be in the middle of a swap -> try again */
        if (++updates_failures > 20) {
          updates_running = false;
          show_error_modal();
          return;
        }
        setTimeout(updates_run, 3000);
      });
  }
  function updates_action(_this, data) {
    button_status(_this, "loading");
    $.post(api['admin/updates'], data, function (response) {
      button_status(_this, "reset");
      if (response.error) {
        show_error_modal(response.message);
      } else if (response.callback) {
        eval(response.callback);
      } else if (response.job) {
        updates_render(response.job);
        updates_run();
      } else {
        window.location.reload();
      }
    }, 'json')
      .fail(function () {
        button_status(_this, "reset");
        show_error_modal();
      });
  }
  $(window).on('beforeunload', function () {
    if (updates_running) {
      return true;
    }
  });
  if ($('.js_updates-run').is('[data-status="running"], [data-status="restoring"]')) {
    updates_run();
  }
  $('body').on('click', '.js_updates-check', function () {
    updates_action($(this), { 'do': 'check' });
  });
  if ($('.js_updates-check[data-auto="1"]').length) {
    $('.js_updates-check').trigger('click');
  } else if ($('.js_updates-nav[data-check-due="1"]').length && !$('.js_updates-check').length) {
    $.post(api['admin/updates'], { 'do': 'check' }, $.noop, 'json');
  }
  $('body').on('click', '.js_updates-start', function () {
    var _this = $(this);
    updates_action(_this, {
      'do': 'start',
      'items': String(_this.data('items')).split(','),
      'backup_db': $('.js_updates-backup-db').is(':checked') ? 1 : 0
    });
  });
  $('body').on('click', '.js_updates-database', function () {
    updates_action($(this), { 'do': 'database' });
  });
  $('body').on('click', '.js_updates-retry', function () {
    updates_action($(this), { 'do': 'retry' });
  });
  $('body').on('click', '.js_updates-cancel', function () {
    updates_action($(this), { 'do': 'cancel' });
  });
  $('body').on('click', '.js_updates-restore', function () {
    var panel = $('.js_updates-run');
    $('body').off('click', '#modal-confirm-ok');
    modal('#modal-confirm', {
      'title': panel.data('restore-title'),
      'message': panel.data('restore-message'),
      'danger': true
    });
    $('body').one('click', '#modal-confirm-ok', function () {
      modal_close();
      updates_action($('.js_updates-restore'), { 'do': 'restore' });
    });
  });


  // admin users
  $('body').on('click', '.js_user-approve', function () {
    var id = $(this).data('id');
    confirm(__['Verify'], __['Are you sure you want to do this?'], function () {
      $.post(api['admin/users'], { 'do': "approve", 'id': id }, function (response) {
        /* check the response */
        if (response.callback) {
          eval(response.callback);
        } else {
          window.location.reload();
        }
      }, 'json')
        .fail(function () {
          show_error_modal();
        });
    });
  });


  // admin posts
  $('body').on('click', '.js_post-approve', function () {
    var id = $(this).data('id');
    confirm(__['Verify'], __['Are you sure you want to do this?'], function () {
      $.post(api['admin/posts'], { 'do': "approve", 'id': id }, function (response) {
        /* check the response */
        if (response.callback) {
          eval(response.callback);
        } else {
          window.location.reload();
        }
      }, 'json')
        .fail(function () {
          show_error_modal();
        });
    });
  });


  // admin verification
  $('body').on('click', '.js_admin-verification-documents', function () {
    var is_page = ($(this).data('handle') == 'page') ? true : false;
    modal('#verification-documents', { 'is_page': is_page, 'photo': $(this).data('photo'), 'passport': $(this).data('passport'), 'website': $(this).data('business-website'), 'address': $(this).data('business-address'), 'message': $(this).data('message'), 'handle': $(this).data('handle'), 'node-id': $(this).data('node-id'), 'request-id': $(this).data('request-id') }, 'large');
  });
  $('body').on('click', '.js_admin-verify', function () {
    var $this = $(this);
    var handle = $this.data('handle');
    var id = $this.data('id');
    confirm(__['Verify'], __['Are you sure you want to verify this request?'], function () {
      $.post(api['admin/verify'], { 'do': 'approve', 'handle': handle, 'id': id }, function (response) {
        /* check the response */
        if (response.callback) {
          eval(response.callback);
        } else {
          modal_close_all();
          remove_verification_request($this);
        }
      }, 'json')
        .fail(function () {
          show_error_modal();
        });
    });
  });
  $('body').on('click', '.js_admin-unverify', function () {
    var $this = $(this);
    var handle = $this.data('handle');
    var id = $this.data('id');
    confirm(__['Decline'], __['Are you sure you want to decline this request?'], function () {
      $.post(api['admin/verify'], { 'do': 'decline', 'handle': handle, 'id': id }, function (response) {
        /* check the response */
        if (response.callback) {
          eval(response.callback);
        } else {
          modal_close_all();
          remove_verification_request($this);
        }
      }, 'json')
        .fail(function () {
          show_error_modal();
        });
    });
  });
  function remove_verification_request($button) {
    var $row = $('.js_admin-verification-row[data-request-id="' + $button.closest('.js_admin-verification-row').data('request-id') + '"]');
    if ($row.length) {
      $row.fadeOut(250, function () {
        $row.remove();
        if (!$('.js_admin-verification-row').length) {
          window.location.reload();
        }
      });
    } else {
      window.location.reload();
    }
  }


  // admin ads
  $('body').on('click', '.js_ads-approve', function () {
    var id = $(this).data('id');
    confirm(__['Verify'], __['Are you sure you want to verify this request?'], function () {
      $.post(api['admin/ads_campaigns'], { 'do': "approve", 'id': id }, function (response) {
        /* check the response */
        if (response.callback) {
          eval(response.callback);
        } else {
          window.location.reload();
        }
      }, 'json')
        .fail(function () {
          show_error_modal();
        });
    });
  });
  $('body').on('click', '.js_ads-decline', function () {
    var id = $(this).data('id');
    confirm(__['Decline'], __['Are you sure you want to decline this request?'], function () {
      $.post(api['admin/ads_campaigns'], { 'do': 'decline', 'id': id }, function (response) {
        /* check the response */
        if (response.callback) {
          eval(response.callback);
        } else {
          window.location.reload();
        }
      }, 'json')
        .fail(function () {
          show_error_modal();
        });
    });
  });


  // admin bank transfer
  $('body').on('click', '.js_admin-bank-accept', function () {
    var id = $(this).data('id');
    confirm(__['Verify'], __['Are you sure you want to verify this request?'], function () {
      $.post(api['admin/bank'], { 'action': "accept", 'id': id }, function (response) {
        /* check the response */
        if (response.callback) {
          eval(response.callback);
        } else {
          window.location.reload();
        }
      }, 'json')
        .fail(function () {
          show_error_modal();
        });
    });
  });
  $('body').on('click', '.js_admin-bank-decline', function () {
    var id = $(this).data('id');
    confirm(__['Decline'], __['Are you sure you want to decline this request?'], function () {
      $.post(api['admin/bank'], { 'action': 'decline', 'id': id }, function (response) {
        /* check the response */
        if (response.callback) {
          eval(response.callback);
        } else {
          window.location.reload();
        }
      }, 'json')
        .fail(function () {
          show_error_modal();
        });
    });
  });


  // admin withdraw
  $('body').on('click', '.js_admin-withdraw', function () {
    var type = $(this).data('type');
    var handle = $(this).data('handle');
    var id = $(this).data('id');
    if (handle == "approve") {
      var _title = __['Mark as Paid'];
      var _message = __['Are you sure you want to approve this request?'];
    } else {
      var _title = __['Decline'];
      var _message = __['Are you sure you want to decline this request?'];
    }
    confirm(_title, _message, function () {
      $.post(api['admin/withdraw'], { 'type': type, 'handle': handle, 'id': id }, function (response) {
        /* check the response */
        if (response.callback) {
          eval(response.callback);
        } else {
          window.location.reload();
        }
      }, 'json')
        .fail(function () {
          show_error_modal();
        });
    });
  });


  // announcement preview
  if ($('.js_announcement-form').length > 0) {
    var announcementPreviewPlaceholder = $('.js_announcement-preview-body').text();
    var announcementPreviewTypes = {
      success: 'border-success/20 bg-success/10',
      warning: 'border-warning/25 bg-warning/10',
      danger: 'border-error/20 bg-error/10',
      info: 'border-info/20 bg-info/10'
    };
    var announcementPreviewTones = $.map(announcementPreviewTypes, function (value) { return value; }).join(' ');

    function sanitizeAnnouncementPreview(content) {
      var parsed = new DOMParser().parseFromString('<div>' + content + '</div>', 'text/html');
      var container = parsed.body.firstElementChild;
      if (!container) {
        return '';
      }
      container.querySelectorAll('script, style, iframe, object, embed, link, meta, base, form, dialog, template').forEach(function (element) {
        element.remove();
      });
      container.querySelectorAll('*').forEach(function (element) {
        Array.from(element.attributes).forEach(function (attribute) {
          var name = attribute.name.toLowerCase();
          var value = attribute.value.trim().toLowerCase();
          var compactValue = value.replace(/[\u0000-\u0020]/g, '');
          if (name === 'style' || name === 'class' || name === 'id' || name === 'srcdoc' || name === 'autofocus' || name === 'contenteditable' || name.indexOf('on') === 0 || ((name === 'href' || name === 'src' || name === 'formaction') && compactValue.indexOf('javascript:') === 0)) {
            element.removeAttribute(attribute.name);
          }
        });
      });
      return container.innerHTML;
    }

    function updateAnnouncementPreview() {
      var type = $('.js_announcement-type').val();
      if (!announcementPreviewTypes[type]) {
        type = 'info';
      }
      var title = $('.js_announcement-title').val().trim();
      var content = $('.js_announcement-content').val();
      if (typeof tinymce !== 'undefined') {
        var editor = tinymce.get('announcement-content');
        if (editor) {
          content = editor.getContent();
        }
      }

      $('.js_announcement-preview')
        .removeClass(announcementPreviewTones)
        .addClass(announcementPreviewTypes[type]);
      $('.js_announcement-preview-title').text(title).toggle(title !== '');
      $('.js_announcement-preview-body').html(sanitizeAnnouncementPreview(content) || announcementPreviewPlaceholder);
      $('.js_announcement-preview-close').toggleClass('hidden', !$('.js_announcement-closable').is(':checked'));
      $('.js_announcement-groups').toggleClass('hidden', $('.js_announcement-audience').val() !== 'groups');
      $('.js_announcement-notification-section').toggleClass('hidden', $('.js_announcement-audience').val() === 'visitors');
      $('.js_announcement-notification-fields').toggleClass('hidden', !$('.js_announcement-notification').is(':checked'));
      var notificationMessage = $('.js_announcement-notification-message');
      if (notificationMessage.length && !notificationMessage.data('edited')) {
        notificationMessage.val(announcementNotificationText(title, content));
      }
    }

    function announcementNotificationText(title, content) {
      var parsed = new DOMParser().parseFromString((content || '').replace(/<\/(p|div|li|h[1-6])>|<br\s*\/?>/gi, ' $&'), 'text/html');
      var body = parsed.body.textContent.replace(/\s+/g, ' ').trim();
      return (title && body) ? title + ': ' + body : (title || body);
    }

    function bindAnnouncementEditor(editor) {
      if (!editor || editor.id !== 'announcement-content' || editor.announcementPreviewBound) {
        return;
      }
      editor.announcementPreviewBound = true;
      editor.on('init input change undo redo', updateAnnouncementPreview);
    }

    $('body').on('input change', '.js_announcement-title, .js_announcement-type, .js_announcement-content, .js_announcement-closable, .js_announcement-audience, .js_announcement-notification', updateAnnouncementPreview);
    $('body').on('input', '.js_announcement-notification-message', function () {
      $(this).data('edited', true);
    });
    $('body').on('click', '.js_announcement-notification-copy', function () {
      $('.js_announcement-notification-message').data('edited', false);
      updateAnnouncementPreview();
    });
    if (typeof tinymce !== 'undefined') {
      tinymce.on('AddEditor', function (event) {
        bindAnnouncementEditor(event.editor);
      });
      bindAnnouncementEditor(tinymce.get('announcement-content'));
    }
    updateAnnouncementPreview();
  }


  // input dependencies
  /* system ads */
  $('#js_ads-place').on('change', function () {
    if ($(this).val() == "pages") {
      $('#js_selected-pages').fadeIn();
      $('#js_selected-groups').hide();
    } else if ($(this).val() == "groups") {
      $('#js_selected-pages').hide();
      $('#js_selected-groups').fadeIn();
    } else {
      $('#js_selected-pages').hide();
      $('#js_selected-groups').hide();
    }
  });
  /* custom fields */
  $('#js_field-for').on('change', function () {
    if ($(this).val() == "user") {
      $('#js_field-place').fadeIn();
      $('#js_field-searchable').fadeIn();
    } else {
      $('#js_field-place').hide();
      $('#js_field-searchable').hide();
    }
    if (['product', 'job', 'offer', 'course'].includes($(this).val())) {
      $('#js_field-showin').hide();
    } else {
      $('#js_field-showin').fadeIn();
    }
  });
  $('#js_field-type').on('change', function () {
    /* selectbox */
    if ($(this).val() == "selectbox" || $(this).val() == "multipleselectbox") {
      $('#js_field-select-options').fadeIn();
    } else {
      $('#js_field-select-options').hide();
    }
    /* textbox */
    if ($(this).val() == "textbox") {
      $('#js_field-clickable').fadeIn();
    } else {
      $('#js_field-clickable').hide();
    }
  });
  /* custom pages */
  $('#js_page-is-redirect').on('change', function () {
    if ($(this).is(":checked")) {
      $('#js_page-redirect').fadeIn();
      $('#js_page-not-redirect').hide();
    } else {
      $('#js_page-redirect').hide();
      $('#js_page-not-redirect').fadeIn();
    }
  });
  /* colored posts */
  $('.js_pattern-type').on('change', function () {
    if ($(this).val() == "color") {
      $('#js_pattern-type-image').hide();
      $('#js_pattern-type-color').fadeIn();
      $('.js_pattern-preview').css("backgroundImage", "linear-gradient(45deg, " + $('.js_pattern-background-color-1').val() + ", " + $('.js_pattern-background-color-2').val() + ")");
    } else {
      $('#js_pattern-type-image').fadeIn();
      $('#js_pattern-type-color').hide();
      $('.js_pattern-preview').css("backgroundImage", "url(" + uploads_path + "/" + $('#pattern-background-image').val() + ")");

    }
  });
  $('.js_pattern-background-color-1').on('change', function () {
    $('.js_pattern-preview').css("backgroundImage", "linear-gradient(45deg, " + $(this).val() + ", " + $('.js_pattern-background-color-2').val() + ")");
  });
  $('.js_pattern-background-color-2').on('change', function () {
    $('.js_pattern-preview').css("backgroundImage", "linear-gradient(45deg, " + $('.js_pattern-background-color-1').val() + ", " + $(this).val() + ")");
  });
  $('#pattern-background-image').on('change propertychange', function () {
    $('.js_pattern-preview').css("backgroundImage", "url(" + uploads_path + "/" + $(this).val() + ")");
  });
  $('.js_pattern-text-color').on('change', function () {
    $('.js_pattern-preview').find('h2').css("color", $(this).val());
  });
  /* custom withdrawal method */
  $('#js_custome-withdrawal').on('click', function () {
    if ($(this).find("input").is(":checked")) {
      $('#js_custome-withdrawal-name').fadeIn();
    } else {
      $('#js_custome-withdrawal-name').hide();
    }
  });
  /* auto-connect */
  $('.js_add-auto-connect-node').on('click', function () {
    var _this = $(this);
    var handle = _this.data('handle');
    switch (handle) {
      case "like":
        var nodes = "pages";
        var nodes_name = __["Pages"];
        break;

      case "join":
        var nodes = "groups";
        var nodes_name = __["Groups"];
        break;

      default:
        var nodes = "users";
        var nodes_name = __["Users"];
        break;
    }
    var uuid = guid();
    var list_selector = `.js_auto-${handle}-nodes-list`;
    var country_field_name = `auto_${handle}_country_${uuid}`;
    var nodes_field_name = `auto_${handle}_nodes_ids_${uuid}`;
    $(list_selector).append(render_template('#auto-connect-node', { nodes, nodes_name, country_field_name, nodes_field_name })).fadeIn();
    tagify_ajax('.js_tagify-ajax-late');
  });
  /* affiliates levels */
  $('.js_affiliates-levels').on('change', function () {
    /* show hide divs with affiliates-levels-2 & affiliates-levels-3 ... etc to 10 */
    var level = $(this).val();
    $('#affiliates-levels-2').hide();
    $('#affiliates-levels-3').hide();
    $('#affiliates-levels-4').hide();
    $('#affiliates-levels-5').hide();
    $('#affiliates-levels-6').hide();
    $('#affiliates-levels-7').hide();
    $('#affiliates-levels-8').hide();
    $('#affiliates-levels-9').hide();
    $('#affiliates-levels-10').hide();
    if (level >= 2) $('#affiliates-levels-2').fadeIn();
    if (level >= 3) $('#affiliates-levels-3').fadeIn();
    if (level >= 4) $('#affiliates-levels-4').fadeIn();
    if (level >= 5) $('#affiliates-levels-5').fadeIn();
    if (level >= 6) $('#affiliates-levels-6').fadeIn();
    if (level >= 7) $('#affiliates-levels-7').fadeIn();
    if (level >= 8) $('#affiliates-levels-8').fadeIn();
    if (level >= 9) $('#affiliates-levels-9').fadeIn();
    if (level >= 10) $('#affiliates-levels-10').fadeIn();
  });


  // admin accordion toggle all
  $('body').on('click', '.js_admin-accordion-toggle', function () {
    var button = $(this);
    var expand = (button.attr('aria-expanded') !== 'true');
    $(button.data('target')).children('.accordion-item').each(function () {
      if (expand) {
        window.HSAccordion.show(this);
      } else {
        window.HSAccordion.hide(this);
      }
    });
    button.attr('aria-expanded', (expand) ? 'true' : 'false');
  });


  // admin api reset
  $('body').on('click', '.js_admin-api-reset', function (e) {
    e.preventDefault();
    confirm(__['Reset API Key'], __['Are you sure you want to reset your API key?'], function () {
      $.post(api['admin/reset'], { "do": "api_reset", "password_check": $("#modal-password-check").val() }, function (response) {
        /* check the response */
        if (response.callback) {
          eval(response.callback);
        } else {
          window.location.reload();
        }
      }, 'json')
        .fail(function () {
          show_error_modal();
        });
    }, true);
  });


  // admin jwt reset
  $('body').on('click', '.js_admin-jwt-reset', function (e) {
    e.preventDefault();
    confirm(__['Reset JWT Key'], __['Are you sure you want to reset your JWT key?'], function () {
      $.post(api['admin/reset'], { "do": "jwt_reset", "password_check": $("#modal-password-check").val() }, function (response) {
        /* check the response */
        if (response.callback) {
          eval(response.callback);
        } else {
          window.location.reload();
        }
      }, 'json')
        .fail(function () {
          show_error_modal();
        });
    }, true);
  });

});
