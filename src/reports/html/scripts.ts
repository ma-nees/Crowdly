export const REPORT_SCRIPTS = `
(function () {
  var dataEl = document.getElementById('crowdly-report-data');
  if (!dataEl) return;
  var payload = JSON.parse(dataEl.textContent || '{}');
  var report = payload.report || {};
  var failures = Array.isArray(payload.failures) ? payload.failures : [];

  var themeBtn = document.getElementById('toggle-theme');
  if (themeBtn) {
    themeBtn.addEventListener('click', function () {
      var current = document.documentElement.getAttribute('data-theme');
      document.documentElement.setAttribute('data-theme', current === 'light' ? 'dark' : 'light');
    });
  }

  var downloadBtn = document.getElementById('download-json');
  if (downloadBtn) {
    downloadBtn.addEventListener('click', function () {
      var blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'report.json';
      a.click();
      URL.revokeObjectURL(url);
    });
  }

  var searchInput = document.getElementById('failure-search');
  var catSelect = document.getElementById('failure-category');
  var statusSelect = document.getElementById('failure-status');
  var tbody = document.getElementById('failures-body');
  var emptyEl = document.getElementById('failures-empty');
  var summaryEl = document.getElementById('failures-summary');

  function renderFailures() {
    if (!tbody) return;
    while (tbody.firstChild) tbody.removeChild(tbody.firstChild);

    var q = (searchInput && searchInput.value || '').toLowerCase();
    var cat = catSelect ? catSelect.value : '';
    var st = statusSelect ? statusSelect.value : '';
    var isFiltered = Boolean(q || cat || st);

    var filtered = failures.filter(function (f) {
      if (cat && f.errorCategory !== cat) return false;
      if (st && String(f.statusCode || '') !== st) return false;
      if (q) {
        var hay = (f.endpoint + ' ' + f.errorCategory + ' ' + f.errorMessage).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });

    var displayed = filtered.slice(0, 500);
    if (summaryEl) {
      var totalFailures = (report.summary && typeof report.summary.failedRequests === 'number')
        ? report.summary.failedRequests
        : failures.length;
      var omitted = Math.max(0, totalFailures - failures.length);
      var parts = ['Total failures: ' + totalFailures, 'Captured records: ' + failures.length];
      if (omitted > 0) parts.push('Omitted records: ' + omitted);
      if (isFiltered) {
        parts.push('Showing ' + displayed.length + ' of ' + filtered.length + ' matching (' + failures.length + ' captured)');
      } else {
        parts.push('Showing ' + displayed.length + ' of ' + failures.length + ' captured failure records.');
      }
      summaryEl.textContent = parts.join(' | ');
    }

    if (emptyEl) emptyEl.style.display = filtered.length === 0 ? 'block' : 'none';

    displayed.forEach(function (f) {
      var tr = document.createElement('tr');
      var cells = [
        f.timestamp || '',
        f.method || '',
        f.endpoint || '',
        f.statusCode !== undefined ? String(f.statusCode) : '-',
        f.errorCategory || '',
        f.errorMessage || '',
        typeof f.latencyMs === 'number' ? f.latencyMs.toFixed(1) + 'ms' : '-'
      ];
      cells.forEach(function (val) {
        var td = document.createElement('td');
        td.textContent = val;
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
  }

  if (searchInput) searchInput.addEventListener('input', renderFailures);
  if (catSelect) catSelect.addEventListener('change', renderFailures);
  if (statusSelect) statusSelect.addEventListener('change', renderFailures);
  renderFailures();
})();
`;
