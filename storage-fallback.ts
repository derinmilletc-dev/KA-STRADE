// Tarayıcıda site verisi engelliyse localStorage/sessionStorage'a dokunmak bile hata fırlatır ve sayfa boş açılır.
// Bu durumda yalnız bu sekme boyunca yaşayan bellek içi bir depo konur. main.tsx'te İLK içe aktarma olmalıdır.
for (const name of ['localStorage', 'sessionStorage'] as const) {
  try { void window[name].length } catch {
    const data = new Map<string, string>()
    const storage: Storage = {
      get length() { return data.size },
      key: index => [...data.keys()][index] ?? null,
      getItem: key => data.get(String(key)) ?? null,
      setItem: (key, value) => { data.set(String(key), String(value)) },
      removeItem: key => { data.delete(String(key)) },
      clear: () => data.clear(),
    }
    try { Object.defineProperty(window, name, {configurable: true, get: () => storage}) } catch { /* tarayıcı izin vermiyorsa eski davranış */ }
  }
}

export {}
