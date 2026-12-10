/* a decimal comma typed in any number field is read as a decimal point (2,5 → 2.5) */
(function () {
  const fix = (e) => {
    const t = e.target;
    if (!t || t.tagName !== 'INPUT' || (t.type && !/^(text|search|)$/.test(t.type))) return;
    const v = t.value;
    if (/^\s*[-+]?\d*,\d+\s*$/.test(v)) t.value = v.replace(',', '.');
  };
  document.addEventListener('change', fix, true);
  document.addEventListener('focusout', fix, true);
  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Enter' || e.key === 'Tab') fix(e);
    },
    true,
  );
})();
