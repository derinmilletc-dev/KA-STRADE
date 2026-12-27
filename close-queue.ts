/** Seri kapatma sırası. Aynı coindeki tek işlem kapatmaları aynı anda yola çıkar (sunucuda coin kilidi sıraya koyar);
 *  "tamamını kapat" gibi tek başına çalışması gerekenler öncekilerin hepsini bekler, sonrakiler de onu. Farklı coinler birbirini beklemez. */
export class CloseQueue {
  private lanes = new Map<string, {all: Promise<unknown>; barrier: Promise<unknown>}>()

  add(coin: string, alongside: boolean, work: () => Promise<void>): Promise<void> {
    const lane = this.lanes.get(coin) ?? {all: Promise.resolve(), barrier: Promise.resolve()}
    const run = (alongside ? lane.barrier : lane.all).then(work).catch(() => undefined)
    this.lanes.set(coin, alongside ? {all: Promise.all([lane.all, run]), barrier: lane.barrier} : {all: run, barrier: run})
    return run
  }
}
