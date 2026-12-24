// Paste this into the console of Pin's service worker. It makes every watch due now, instead of
// tomorrow, and starts the check.
indexedDB.open('pin').onsuccess = ({ target: { result: db } }) => {
  const change = db.transaction('checks', 'readwrite')
  change.objectStore('checks').openCursor().onsuccess = ({ target: { result: cursor } }) => {
    if (!cursor) return
    cursor.update({ ...cursor.value, nextCheckAt: 0 })
    cursor.continue()
  }
  change.oncomplete = () => {
    db.close()
    chrome.alarms.create('hourly', { when: Date.now(), periodInMinutes: 60 })
  }
}
