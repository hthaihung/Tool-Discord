// Child process for verify_all.js: a viewer PLI after garbage collection must not segfault.
const ndc = require('@lng2004/node-datachannel');
const { DaveVoiceConnection } = require('../services/daveRtcClient');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const viewer = new ndc.PeerConnection('viewer', { iceServers: [] });
  const viewerTracks = [];
  viewer.onTrack((track) => {
    viewerTracks.push(track);
    if (track.mid() === '1') track.setMediaHandler(new ndc.RtcpReceivingSession());
  });

  const conn = new DaveVoiceConnection({
    kind: 'stream', label: 'TEST', userId: '1', serverId: '2', channelId: '3', daveGroupId: '3',
    sessionId: 's', token: 't', endpoint: 'localhost', enableVideo: true, logger: () => {},
  });
  conn.audioSsrc = 11;
  conn.videoSsrc = 1111;
  conn.videoRtxSsrc = 1112;
  let offer;
  conn._sendJson = (op, d) => { if (d?.sdp) offer = d.sdp; };
  conn.setVideoState = () => {};
  let pli = 0;
  conn.on('rtcpFeedback', () => { pli += 1; });
  conn._performWebRtcHandshake();
  while (!offer) await sleep(50);

  viewer.setRemoteDescription(offer, 'offer');
  while (viewer.gatheringState() !== 'complete') await sleep(50);
  conn.pc.setRemoteDescription(viewer.localDescription().sdp, 'answer');
  while (conn.pc.state() !== 'connected' || viewer.state() !== 'connected') await sleep(50);

  for (let i = 0; i < 5; i++) { global.gc(); await sleep(20); }

  const frame = Buffer.concat([Buffer.from([0, 0, 0, 1, 0x65]), Buffer.alloc(100, 7)]);
  const videoTrack = viewerTracks.find((t) => t.mid() === '1');
  for (let i = 0; i < 40 && !pli; i++) {
    if (conn.videoTrack.isOpen()) conn.videoTrack.sendMessageBinary(frame);
    await sleep(50);
    videoTrack.requestKeyframe();
  }
  if (!pli) throw new Error('PLI never reached the sender');
  conn.destroy();
  viewer.close();

  // destroy() must settle a pending connect() at once, not 15s later.
  const pending = new DaveVoiceConnection({ kind: 'voice', label: 'TEST', endpoint: 'localhost:1', logger: () => {} });
  pending._openWebSocket = () => {};
  const result = pending.connect(15000).then(() => 'resolved', (err) => err.message);
  pending.destroy();
  const message = await Promise.race([result, sleep(1000).then(() => 'still pending')]);
  if (!message.includes('destroyed')) throw new Error(`connect() after destroy: ${message}`);
}

main().then(() => process.exit(0), (err) => { console.error(err); process.exit(1); });
