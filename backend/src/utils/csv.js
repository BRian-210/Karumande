function csvValue(value) {
  if (value === null || value === undefined) return '';
  let text = String(value);
  if (/^[\u0000-\u0020\uFEFF]*[=+\-@]/.test(text)) {
    text = `'${text}`;
  }
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

module.exports = { csvValue };
