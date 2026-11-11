/* Standalone browser storage for user-selected media. */
(() => {
  'use strict';

  // A private, application-specific namespace. No other database is opened.
  const DB_NAME = 'luma-media-store-8d345e44-ff47-4ff0-9cd9-6e0361218af3';
  const STORE_NAME = 'media-v1';
  const DB_VERSION = 1;
  let opening = null;

  function fail(message, cause) {
    const error = new Error(message);
    if (cause) error.cause = cause;
    return error;
  }

  function openDatabase() {
    if (opening) return opening;
    if (!globalThis.indexedDB) {
      return Promise.reject(fail('IndexedDB 不可用，请检查浏览器设置和当前页面来源。'));
    }

    opening = new Promise((resolve, reject) => {
      let request;
      let settled = false;
      try {
        request = indexedDB.open(DB_NAME, DB_VERSION);
      } catch (error) {
        reject(fail('打开媒体数据库失败。', error));
        return;
      }
      request.onupgradeneeded = (event) => {
        // Only initialize a new database; never change an existing one.
        if (event.oldVersion === 0) {
          request.result.createObjectStore(STORE_NAME, { keyPath: 'id' });
        } else {
          request.transaction.abort();
        }
      };
      request.onblocked = () => {
        if (!settled) {
          settled = true;
          reject(fail('打开媒体数据库受阻，请关闭占用同一数据库的其他页面后重试。'));
        }
      };
      request.onerror = () => {
        if (!settled) {
          settled = true;
          reject(fail('打开媒体数据库失败。', request.error));
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        if (settled) {
          db.close();
          return;
        }
        settled = true;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.close();
          reject(fail('媒体数据库结构不匹配，未修改该数据库。'));
          return;
        }
        db.onversionchange = () => {
          db.close();
          opening = null;
        };
        db.onclose = () => { opening = null; };
        resolve(db);
      };
    }).catch((error) => {
      opening = null;
      throw error;
    });
    return opening;
  }

  function mediaKind(file) {
    const type = (file.type || '').toLowerCase();
    if (type.startsWith('image/')) return 'image';
    if (type.startsWith('video/')) return 'video';
    if (type.startsWith('audio/')) return 'audio';
    if (type.startsWith('font/') || /^(application\/(font-woff|x-font-ttf|x-font-opentype|vnd\.ms-fontobject))$/.test(type) ||
        /\.(woff2?|ttf|otf|eot)$/i.test(file.name)) return 'font';
    throw fail('文件类型不受支持：请选择图片、视频、音频或字体文件。');
  }

  async function checkCapacity(size) {
    if (!navigator.storage || typeof navigator.storage.estimate !== 'function') return;
    let estimate;
    try {
      estimate = await navigator.storage.estimate();
    } catch (error) {
      throw fail('检查浏览器存储额度失败，请检查站点存储设置后重试。', error);
    }
    if (Number.isFinite(estimate.quota) && Number.isFinite(estimate.usage) &&
        size > estimate.quota - estimate.usage) {
      throw fail('浏览器存储空间不足，请释放空间后重试。');
    }
  }

  async function transact(mode, operation) {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      let tx;
      let request;
      let value;
      try {
        tx = db.transaction(STORE_NAME, mode);
        request = operation(tx.objectStore(STORE_NAME));
        request.onsuccess = () => { value = request.result; };
      } catch (error) {
        if (tx) {
          try { tx.abort(); } catch (_) { /* already inactive */ }
        }
        reject(fail('启动媒体存储操作失败。', error));
        return;
      }
      tx.oncomplete = () => resolve(value);
      tx.onabort = () => {
        const cause = tx.error || request.error;
        const message = cause && cause.name === 'QuotaExceededError'
          ? '浏览器存储空间不足，请释放空间后重试。'
          : '媒体存储操作失败，事务已取消。';
        reject(fail(message, cause));
      };
      // Request errors normally abort the transaction; success is reported only on complete.
      tx.onerror = () => {};
    });
  }

  function validateId(id) {
    if (typeof id !== 'string' || !id) throw fail('媒体 ID 必须是非空字符串。');
  }

  const api = {
    async put(file) {
      if (!(file instanceof File)) throw fail('put 需要接收 File 对象。');
      const kind = mediaKind(file);
      if (!globalThis.crypto || typeof globalThis.crypto.randomUUID !== 'function') {
        throw fail('crypto.randomUUID 不可用，请使用安全上下文。');
      }
      await checkCapacity(file.size);
      const metadata = {
        id: crypto.randomUUID(), name: file.name, size: file.size,
        type: file.type, kind
      };
      // add prevents even an exceptionally unlikely ID collision from overwriting a record.
      await transact('readwrite', (store) => store.add({ ...metadata, blob: file }));
      return metadata;
    },
    async get(id) {
      validateId(id);
      const record = await transact('readonly', (store) => store.get(id));
      if (record === undefined) return null;
      if (!record || !(record.blob instanceof Blob)) throw fail('媒体记录损坏，未读取到 Blob。');
      return record.blob;
    },
    async remove(id) {
      validateId(id);
      await transact('readwrite', (store) => store.delete(id));
    },
    async restoreUrl(id) {
      const blob = await api.get(id);
      if (blob === null) return null;
      if (!globalThis.URL || typeof URL.createObjectURL !== 'function') {
        throw fail('当前环境不支持创建 object URL。');
      }
      return URL.createObjectURL(blob);
    }
  };

  window.LumaMediaStore = api;
})();
