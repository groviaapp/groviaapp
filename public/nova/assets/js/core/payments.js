/**
 * Grovia Payments & Monetization Client Controller (Paystack, Wallet, Pro Packages, Tips, Funding)
 */
(function ($) {
  'use strict';

  $(function () {
    // 1. Pay with Paystack from #payment modal
    $('body').on('click', '.js_payment-paystack', function () {
      var btn = $(this);
      var errBox = btn.closest('.modal__body').find('.js_payment-error');
      errBox.addClass('hidden').text('');
      btn.prop('disabled', true);
      $.post(ajax_path + 'payments/paystack.php', {
        handle: btn.data('handle') || 'wallet',
        id: btn.data('id') || '',
        price: btn.data('price') || 0
      }, function (res) {
        btn.prop('disabled', false);
        if (res && res.callback) {
          eval(res.callback);
          return;
        }
        if (res && res.error) {
          errBox.removeClass('hidden').text(res.message || 'Payment could not be started.');
          return;
        }
        if (res && res.message) {
          errBox.removeClass('hidden alert-error alert-danger').addClass('alert-success').text(res.message);
        }
      }, 'json').fail(function () {
        btn.prop('disabled', false);
        errBox.removeClass('hidden').text('Payment gateway connection failed. Please try again.');
      });
    });

    // 2. Pay with Grovia Wallet from #payment modal
    $('body').on('click', '.js_payment-wallet', function () {
      var btn = $(this);
      var errBox = btn.closest('.modal__body').find('.js_payment-error');
      errBox.addClass('hidden').text('');
      btn.prop('disabled', true);
      var handle = String(btn.data('handle') || 'packages');
      var doMap = {
        packages: 'wallet_package_payment',
        donate: 'wallet_donate',
        paid_post: 'wallet_paid_post',
        movies: 'wallet_movie_payment',
        monetization: 'wallet_monetization_payment',
        marketplace: 'wallet_marketplace'
      };
      $.post(ajax_path + 'payments/wallet.php', {
        'do': doMap[handle] || 'wallet_package_payment',
        handle: handle,
        id: btn.data('id') || '',
        package_id: btn.data('id') || '',
        post_id: btn.data('id') || '',
        price: btn.data('price') || 0,
        amount: btn.data('price') || 0
      }, function (res) {
        btn.prop('disabled', false);
        if (res && res.callback) {
          eval(res.callback);
          return;
        }
        if (res && res.error) {
          errBox.removeClass('hidden').text(res.message || 'Wallet payment failed.');
          return;
        }
        window.location.reload();
      }, 'json').fail(function () {
        btn.prop('disabled', false);
        errBox.removeClass('hidden').text('Wallet payment failed. Please try again.');
      });
    });

    // 3. Try Free Pro Package (.js_try-package)
    $('body').on('click', '.js_try-package', function () {
      var btn = $(this);
      btn.prop('disabled', true);
      $.post(ajax_path + 'payments/trial.php', { package_id: btn.data('id') }, function (res) {
        btn.prop('disabled', false);
        if (res && res.callback) {
          eval(res.callback);
        } else if (res && res.error) {
          if (typeof modal === 'function') modal('#modal-message', { title: 'Notice', message: res.message });
        } else {
          window.location.href = '/settings/membership';
        }
      }, 'json').fail(function () {
        btn.prop('disabled', false);
      });
    });
  });
})(window.jQuery);
