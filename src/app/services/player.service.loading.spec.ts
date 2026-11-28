import { TestBed } from '@angular/core/testing';
import { PlayerService } from './player.service';
import { RHYTHM_PERCUSSION } from './synth-instruments';

describe('PlayerService.loadInstrument', () => {
  let service: PlayerService;

  beforeEach(() => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({});
    service = TestBed.inject(PlayerService);
  });

  it('prepares a synthesized instrument without downloading anything', async () => {
    const send = spyOn(XMLHttpRequest.prototype, 'send').and.callThrough();
    await service.loadInstrument(RHYTHM_PERCUSSION);
    expect(send).not.toHaveBeenCalled();
    expect(service.isReady).toBeTrue();
  });

  it('rejects (instead of hanging) when a sample cannot be downloaded, and a later call retries', async () => {
    const send = spyOn(XMLHttpRequest.prototype, 'send').and.callFake(function (
      this: XMLHttpRequest,
    ) {
      this.onerror?.(new ProgressEvent('error'));
    });
    await expectAsync(service.loadInstrument('piano')).toBeRejected();

    // the failed load must not block other instruments...
    await service.loadInstrument(RHYTHM_PERCUSSION);
    // ...nor a retry once the network is back
    send.and.callThrough();
    await expectAsync(service.loadInstrument('piano')).toBeResolved();
    expect(service.isReady).toBeTrue();
  }, 30000);

  it('rejects on an HTTP error status', async () => {
    const open = XMLHttpRequest.prototype.open;
    spyOn(XMLHttpRequest.prototype, 'open').and.callFake(function (
      this: XMLHttpRequest,
      method: string,
    ) {
      open.call(
        this,
        method,
        new URL('samples/does-not-exist.mp3', document.baseURI).href,
        true,
      );
    });
    await expectAsync(service.loadInstrument('piano')).toBeRejected();
  }, 30000);
});
