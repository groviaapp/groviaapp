/**
 * admin dashboard js
 *
 * @package Sngine
 * @author Zamblek
 */


// read dashboard data
function admin_dashboard_data() {
  var node = document.getElementById('admin-dashboard-data');
  if (!node) {
    return null;
  }
  try {
    return JSON.parse(node.textContent);
  } catch (e) {
    return null;
  }
}


// token
function admin_dashboard_token(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}


// rgb
var admin_dashboard_rgb_cache = {};
function admin_dashboard_rgb(name) {
  if (admin_dashboard_rgb_cache[name]) {
    return admin_dashboard_rgb_cache[name];
  }
  var canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  var context = canvas.getContext('2d', { willReadFrequently: true });
  context.fillStyle = '#000';
  context.fillStyle = admin_dashboard_token(name) || '#000';
  context.fillRect(0, 0, 1, 1);
  var pixel = context.getImageData(0, 0, 1, 1).data;
  return admin_dashboard_rgb_cache[name] = [pixel[0], pixel[1], pixel[2]];
}


// color
function admin_dashboard_color(name, alpha) {
  var color = admin_dashboard_rgb(name);
  var base = admin_dashboard_rgb('--color-base-100');
  var mix = color.map(function (value, i) {
    return Math.round(value * alpha + base[i] * (1 - alpha));
  });
  return '#' + mix.map(function (value) {
    return ('0' + value.toString(16)).slice(-2);
  }).join('');
}


// palette
function admin_dashboard_palette(config) {
  var tones = config.colors || [['--color-info', 1], ['--color-info', 0.7], ['--color-info', 0.45], ['--color-info', 0.25], ['--color-base-content', 0.3], ['--color-base-content', 0.15]];
  return tones.map(function (tone) {
    return admin_dashboard_color(tone[0], tone[1]);
  });
}


// money
function admin_dashboard_money(value, currency, decimals) {
  var amount = Number(value || 0).toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  if (!currency) {
    return amount;
  }
  return (currency.dir === 'right') ? amount + currency.symbol : currency.symbol + amount;
}


// number
function admin_dashboard_number(value) {
  return Number(value || 0).toLocaleString();
}


// total
function admin_dashboard_total(config) {
  return (config.series || []).reduce(function (sum, item) {
    if (typeof item === 'object' && item !== null) {
      return sum + (item.data || []).reduce(function (s, v) { return s + Number(v || 0); }, 0);
    }
    return sum + Number(item || 0);
  }, 0);
}


// max
function admin_dashboard_max(config) {
  var max = 0;
  (config.series || []).forEach(function (item) {
    (item.data || []).forEach(function (value) {
      max = Math.max(max, Number(value || 0));
    });
  });
  if (config.stacked && config.series && config.series.length) {
    config.series[0].data.forEach(function (v, i) {
      var sum = config.series.reduce(function (s, item) { return s + Number(item.data[i] || 0); }, 0);
      max = Math.max(max, sum);
    });
  }
  return max;
}


// base options
function admin_dashboard_base(config, currency) {
  var dark = document.documentElement.getAttribute('data-theme') === 'admin-dark';
  var format = function (value) {
    return (config.money) ? admin_dashboard_money(value, currency, 2) : admin_dashboard_number(value);
  };
  return {
    chart: {
      height: config.height || 280,
      toolbar: { show: false },
      zoom: { enabled: false },
      fontFamily: 'inherit',
      background: 'transparent',
      animations: { enabled: !config.sample }
    },
    theme: { mode: dark ? 'dark' : 'light' },
    colors: admin_dashboard_palette(config),
    dataLabels: { enabled: false },
    grid: {
      borderColor: admin_dashboard_color('--color-base-content', 0.1),
      strokeDashArray: 4,
      padding: { left: 8, right: 8, top: -8 }
    },
    legend: { show: false },
    tooltip: {
      enabled: !config.sample,
      y: { formatter: format }
    },
    states: config.sample ? { hover: { filter: { type: 'none' } }, active: { filter: { type: 'none' } } } : {},
    _format: format
  };
}


// axis options
function admin_dashboard_axis(options, config, currency) {
  var muted = admin_dashboard_color('--color-base-content', 0.5);
  options.xaxis = {
    categories: config.categories || [],
    axisBorder: { show: false },
    axisTicks: { show: false },
    tooltip: { enabled: false },
    labels: { style: { colors: muted, fontSize: '11px' } }
  };
  options.yaxis = {
    min: 0,
    labels: {
      style: { colors: muted, fontSize: '11px' },
      formatter: function (value) {
        return (config.money) ? admin_dashboard_money(value, currency, 0) : admin_dashboard_number(value);
      }
    }
  };
  if (!config.money) {
    var max = admin_dashboard_max(config);
    if (max < 6) {
      options.yaxis.max = Math.max(Math.ceil(max), 1);
      options.yaxis.tickAmount = options.yaxis.max;
    } else {
      options.yaxis.forceNiceScale = true;
      options.yaxis.decimalsInFloat = 0;
    }
  }
  return options;
}


// gradient fill
function admin_dashboard_gradient(colors, from) {
  return {
    type: 'gradient',
    gradient: {
      type: 'vertical',
      shadeIntensity: 0,
      gradientToColors: colors,
      opacityFrom: from,
      opacityTo: 0,
      stops: [0, 95]
    }
  };
}


// sparkline
function admin_dashboard_spark(el, config, currency) {
  var options = admin_dashboard_base(config, currency);
  var color = admin_dashboard_color('--color-info', 1);
  options.chart.type = 'area';
  options.chart.height = 48;
  options.chart.sparkline = { enabled: true };
  options.series = config.series;
  options.colors = [color];
  options.stroke = { curve: 'smooth', width: 2 };
  options.fill = admin_dashboard_gradient([color], 0.3);
  options.xaxis = { categories: config.categories || [] };
  options.yaxis = { min: 0 };
  options.tooltip.fixed = { enabled: false };
  options.tooltip.x = { show: true };
  options.tooltip.marker = { show: false };
  return options;
}


// area chart
function admin_dashboard_area(el, config, currency) {
  var options = admin_dashboard_axis(admin_dashboard_base(config, currency), config, currency);
  var colors = [admin_dashboard_color('--color-primary', 1), admin_dashboard_color('--color-info', 1)];
  var axis = options.yaxis;
  options.chart.type = 'area';
  options.series = config.series;
  options.colors = colors;
  options.stroke = { curve: 'smooth', width: 2.5 };
  options.fill = admin_dashboard_gradient(colors, 0.22);
  options.markers = { size: 0, hover: { size: 5 } };
  options.yaxis = config.series.map(function (item, i) {
    var max = Math.max.apply(null, item.data.map(Number).concat([0]));
    var single = {
      seriesName: item.name,
      opposite: (i > 0),
      min: 0,
      forceNiceScale: true,
      decimalsInFloat: 0,
      labels: { style: { colors: colors[i], fontSize: '11px' }, formatter: axis.labels.formatter }
    };
    if (max < 6) {
      single.max = Math.max(Math.ceil(max), 1);
      single.tickAmount = single.max;
      delete single.forceNiceScale;
    }
    return single;
  });
  options.tooltip.shared = true;
  options.tooltip.intersect = false;
  return options;
}


// column chart
function admin_dashboard_column(el, config, currency) {
  var options = admin_dashboard_axis(admin_dashboard_base(config, currency), config, currency);
  options.chart.type = 'bar';
  options.chart.stacked = !!config.stacked;
  options.series = config.series;
  options.plotOptions = { bar: { columnWidth: '50%', borderRadius: 4, borderRadiusApplication: 'end', borderRadiusWhenStacked: 'last' } };
  if (config.highlight) {
    var last = (config.categories || []).length - 1;
    options.plotOptions.bar.distributed = true;
    options.colors = (config.categories || []).map(function (label, i) {
      return admin_dashboard_color('--color-info', (i === last) ? 1 : 0.3);
    });
    options.yaxis.labels.show = false;
    options.grid.show = false;
  }
  options.tooltip.shared = true;
  options.tooltip.intersect = false;
  return options;
}


// donut chart
function admin_dashboard_donut(el, config, currency) {
  var options = admin_dashboard_base(config, currency);
  var format = options._format;
  var total = admin_dashboard_total(config);
  var text = admin_dashboard_token('--color-base-content');
  options.chart.type = 'donut';
  options.stroke = { width: 3, colors: [admin_dashboard_color('--color-base-100', 1)] };
  if (total > 0) {
    options.series = config.series;
    options.labels = config.labels;
  } else {
    options.series = [1];
    options.labels = [''];
    options.colors = [admin_dashboard_color('--color-base-content', 0.1)];
    options.tooltip.enabled = false;
  }
  options.plotOptions = {
    pie: {
      expandOnClick: false,
      donut: {
        size: '72%',
        labels: {
          show: total > 0,
          name: { fontSize: '12px', color: admin_dashboard_color('--color-base-content', 0.55), offsetY: 22 },
          value: { fontSize: '22px', fontWeight: 600, color: text, offsetY: -12, formatter: function (value) { return format(value); } },
          total: { show: true, showAlways: true, label: ' ', color: text, formatter: function () { return format(total); } }
        }
      }
    }
  };
  return options;
}


// radial chart
function admin_dashboard_radial(el, config, currency) {
  var options = admin_dashboard_base(config, currency);
  options.chart.type = 'radialBar';
  options.chart.sparkline = { enabled: true };
  options.series = config.series;
  options.labels = config.labels;
  options.stroke = { lineCap: 'round' };
  options.plotOptions = {
    radialBar: {
      hollow: { size: '62%' },
      track: { background: admin_dashboard_color('--color-base-content', 0.08), strokeWidth: '100%' },
      dataLabels: {
        name: { show: true, fontSize: '11px', color: admin_dashboard_color('--color-base-content', 0.55), offsetY: 16 },
        value: { show: true, fontSize: '18px', fontWeight: 600, color: admin_dashboard_token('--color-base-content'), offsetY: -10, formatter: function (value) { return Math.round(value) + '%'; } }
      }
    }
  };
  return options;
}


// render
function admin_dashboard_render(config, currency) {
  var el = document.getElementById(config.id);
  var renderers = {
    spark: admin_dashboard_spark,
    area: admin_dashboard_area,
    column: admin_dashboard_column,
    donut: admin_dashboard_donut,
    radial: admin_dashboard_radial
  };
  if (!el || !renderers[config.type]) {
    return;
  }
  var empty = document.querySelector('[data-chart-empty="' + config.id + '"]');
  if (empty && !config.sample && admin_dashboard_total(config) <= 0) {
    el.hidden = true;
    empty.hidden = false;
    return;
  }
  var options = renderers[config.type](el, config, currency);
  delete options._format;
  var chart = new ApexCharts(el, options);
  chart.render();
  admin_dashboard_charts.push(chart);
}


// draw
var admin_dashboard_charts = [];
function admin_dashboard_draw() {
  admin_dashboard_charts.forEach(function (chart) {
    chart.destroy();
  });
  admin_dashboard_charts = [];
  admin_dashboard_rgb_cache = {};
  admin_dashboard.charts.forEach(function (config) {
    admin_dashboard_render(config, admin_dashboard.currency);
  });
}


// init
var admin_dashboard = admin_dashboard_data();
if (admin_dashboard && admin_dashboard.charts && typeof ApexCharts !== 'undefined') {
  admin_dashboard_draw();
  new MutationObserver(admin_dashboard_draw).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
}
