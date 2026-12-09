"use strict";
const scopePath = new URL(self.registration.scope).pathname;
const cachePrefix = `chislo-v14:${scopePath}:`;
const cacheName = cachePrefix + "__BUILD_REVISION__";
const entryUrl = new URL("index.html", self.registration.scope).href;
const precacheFiles = ["index.html", "manifest.webmanifest", "icon-192.png", "icon-512.png", "apple-touch-icon.png"];
self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cacheStorage = await caches.open(cacheName);
    await cacheStorage.addAll(precacheFiles.map((filePath) => new Request(new URL(filePath, self.registration.scope), {cache: "reload"})));
    await self.skipWaiting();
  })());
});
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const oldCaches = await caches.keys();
    await Promise.all(oldCaches.filter((name) => name !== cacheName && name.startsWith(cachePrefix)).map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});
self.addEventListener("fetch", (event) => {
  const requestUrl = new URL(event.request.url);
  if (event.request.method !== "GET" || requestUrl.origin !== self.location.origin || !requestUrl.pathname.startsWith(scopePath)) return;
  if (event.request.mode === "navigate" && [scopePath, scopePath + "index.html"].includes(requestUrl.pathname)) {
    event.respondWith((async () => {
      const cacheStorage = await caches.open(cacheName);
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 6000);
      try {
        const response = await fetch(event.request, {cache: "no-cache", signal: controller.signal});
        if (!response.ok) throw new Error("Unavailable");
        await cacheStorage.put(entryUrl, response.clone());
        return response;
      } catch (error) {
        return await cacheStorage.match(entryUrl) || new Response("Подключитесь к интернету и попробуйте снова.", {status:503,headers:{"Content-Type":"text/plain; charset=utf-8"}});
      } finally { clearTimeout(timeout); }
    })());
  } else if (precacheFiles.some((filePath) => new URL(filePath, self.registration.scope).pathname === requestUrl.pathname)) {
    event.respondWith((async () => {
      const cacheStorage = await caches.open(cacheName);
      return await cacheStorage.match(event.request) || fetch(event.request);
    })());
  }
});
