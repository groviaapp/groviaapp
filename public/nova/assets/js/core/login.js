/**
 * login js
 * 
 * @package Sngine
 * @author Zamblek
 */

$(function () {

  $('body').on('click', '.js_login, .js_chat-start, .js_friend-add, .js_follow, .js_like-page, .js_join-group, .js_go-event, .js_interest-event, .js_job-apply, .js_course-enroll, .js_shopping-add-to-cart, .js_sneak-peak, .js_translator', function () {
    modal('#modal-login');
  });


  // handle announcment
  /* hide */
  $('body').on('click', '.js_announcment-remover', function () {
    var id = String($(this).data('id'));
    var hidden = getCookie('hidden_announcements').split(',').filter(Boolean);
    if (hidden.indexOf(id) === -1) {
      hidden.push(id);
    }
    setCookie('hidden_announcements', hidden.slice(-50).join(','), 365);
    $(this).closest('.js_announcement').fadeOut();
  });

});