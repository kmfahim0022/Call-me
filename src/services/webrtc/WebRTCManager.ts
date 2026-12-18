import { CallStatsMetrics, NetworkQuality, UserSettings } from '../../types';

export const PUBLIC_STUN_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun3.l.google.com:19302' },
  { urls: 'stun:stun4.l.google.com:19302' },
];

export interface TranscriptDataPacket {
  type: 'transcript';
  id: string;
  speakerId: string;
  speakerName: string;
  text: string;
  translatedText?: string;
  isFinal: boolean;
  lang: string;
  offsetSec: number;
  timestamp: number;
}

interface NetworkInformationLike {
  effectiveType?: string;
  downlink?: number;
  rtt?: number;
}

export function getEffectiveNetworkType(): string {
  const nav = navigator as unknown as { connection?: NetworkInformationLike };
  return nav.connection?.effectiveType || 'wifi/broadband';
}

export function getAdaptiveTargetBitrate(effectiveType: string, adaptiveEnabled: boolean): number {
  if (!adaptiveEnabled) return 48000;
  switch (effectiveType) {
    case 'slow-2g':
    case '2g':
      return 16000;
    case '3g':
      return 28000;
    case '4g':
      return 48000;
    default:
      return 64000;
  }
}

export function optimizeOpusSdp(sdp: string, bitrateBps: number): string {
  const lines = sdp.split('\r\n');
  let opusPayload: string | null = null;
  for (const line of lines) {
    const match = line.match(/^a=rtpmap:(\d+)\s+opus\/48000/i);
    if (match) {
      opusPayload = match[1];
      break;
    }
  }
  if (!opusPayload) return sdp;

  const opusParams = `minptime=10;useinbandfec=1;usedtx=1;stereo=0;maxaveragebitrate=${bitrateBps}`;
  let fmtpFound = false;
  const updated = lines.map((line) => {
    if (line.startsWith(`a=fmtp:${opusPayload} `)) {
      fmtpFound = true;
      return `a=fmtp:${opusPayload} ${opusParams}`;
    }
    return line;
  });

  if (!fmtpFound) {
    const rtpmapIdx = updated.findIndex((l) => l.startsWith(`a=rtpmap:${opusPayload} `));
    if (rtpmapIdx !== -1) {
      updated.splice(rtpmapIdx + 1, 0, `a=fmtp:${opusPayload} ${opusParams}`);
    }
  }
  return updated.join('\r\n');
}

export interface WebRTCCallbacks {
  onIceCandidate: (candidate: RTCIceCandidateInit) => void;
  onRemoteStream: (stream: MediaStream) => void;
  onConnectionStateChange: (state: RTCPeerConnectionState, iceState: RTCIceConnectionState) => void;
  onStatsUpdate: (stats: CallStatsMetrics) => void;
  onTranscriptPacket: (packet: TranscriptDataPacket) => void;
}

export class WebRTCManager {
  private pc: RTCPeerConnection | null = null;
  private localStream: MediaStream | null = null;
  private remoteStream: MediaStream | null = null;
  private dataChannel: RTCDataChannel | null = null;
  private statsInterval: number | null = null;
  private prevBytesSent = 0;
  private prevStatsTimestamp = 0;
  private pendingRemoteCandidates: RTCIceCandidateInit[] = [];
  private remoteDescriptionSet = false;
  private adaptiveBitrate = true;
  private callbacks: WebRTCCallbacks;

  constructor(callbacks: WebRTCCallbacks) {
    this.callbacks = callbacks;
  }

  async initPeerConnection(settings: UserSettings, isCaller: boolean): Promise<void> {
    this.cleanup();
    this.adaptiveBitrate = settings.adaptiveBitrate;

    // 1. Acquire microphone audio with HD voice DSP constraints
    const audioConstraints: MediaTrackConstraints = {
      echoCancellation: settings.echoCancellation,
      noiseSuppression: settings.noiseSuppression,
      autoGainControl: settings.autoGainControl,
      channelCount: 1,
      sampleRate: 48000,
    };
    if (settings.preferredInputId && settings.preferredInputId !== 'default') {
      audioConstraints.deviceId = { ideal: settings.preferredInputId };
    }

    try {
      this.localStream = await navigator.mediaDevices.getUserMedia({
        audio: audioConstraints,
        video: false,
      });
    } catch (error) {
      const name = (error as { name?: string })?.name || '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        throw new Error('Microphone permission denied. Please grant microphone access to place or answer calls.');
      }
      if (name === 'NotFoundError') {
        throw new Error('No microphone detected on this device.');
      }
      throw new Error('Unable to access microphone audio stream.');
    }

    // 2. Initialize peer connection with public STUN-only ICE servers
    this.pc = new RTCPeerConnection({
      iceServers: PUBLIC_STUN_SERVERS,
      iceCandidatePoolSize: 4,
      bundlePolicy: 'max-bundle',
      rtcpMuxPolicy: 'require',
    });

    this.remoteStream = new MediaStream();

    for (const track of this.localStream.getTracks()) {
      this.pc.addTrack(track, this.localStream);
    }

    this.pc.ontrack = (event) => {
      if (event.streams && event.streams[0]) {
        event.streams[0].getTracks().forEach((t) => {
          if (this.remoteStream && !this.remoteStream.getTracks().some((et) => et.id === t.id)) {
            this.remoteStream.addTrack(t);
          }
        });
      } else if (event.track && this.remoteStream) {
        this.remoteStream.addTrack(event.track);
      }
      if (this.remoteStream) {
        this.callbacks.onRemoteStream(this.remoteStream);
      }
    };

    this.pc.onicecandidate = (event) => {
      if (event.candidate) {
        this.callbacks.onIceCandidate(event.candidate.toJSON());
      }
    };

    this.pc.onconnectionstatechange = () => {
      if (!this.pc) return;
      this.callbacks.onConnectionStateChange(this.pc.connectionState, this.pc.iceConnectionState);
    };

    this.pc.oniceconnectionstatechange = () => {
      if (!this.pc) return;
      this.callbacks.onConnectionStateChange(this.pc.connectionState, this.pc.iceConnectionState);
      if (this.pc.iceConnectionState === 'disconnected') {
        try {
          this.pc.restartIce();
        } catch {
          // Ignore if unsupported
        }
      }
    };

    if (isCaller) {
      const dc = this.pc.createDataChannel('afx-transcript', { ordered: true });
      this.bindDataChannel(dc);
    } else {
      this.pc.ondatachannel = (event) => {
        if (event.channel.label === 'afx-transcript') {
          this.bindDataChannel(event.channel);
        }
      };
    }

    this.startStatsMonitor();
  }

  private bindDataChannel(channel: RTCDataChannel) {
    this.dataChannel = channel;
    channel.onmessage = (event) => {
      try {
        const parsed = JSON.parse(String(event.data)) as TranscriptDataPacket;
        if (parsed.type === 'transcript') {
          this.callbacks.onTranscriptPacket(parsed);
        }
      } catch {
        // Ignore malformed packets
      }
    };
  }

  sendTranscriptPacket(packet: TranscriptDataPacket) {
    if (this.dataChannel && this.dataChannel.readyState === 'open') {
      try {
        this.dataChannel.send(JSON.stringify(packet));
      } catch {
        // Ignore transient send error
      }
    }
  }

  async createOffer(): Promise<{ type: string; sdp: string }> {
    if (!this.pc) throw new Error('PeerConnection is not initialized');
    const offer = await this.pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: false });
    const bitrate = getAdaptiveTargetBitrate(getEffectiveNetworkType(), this.adaptiveBitrate);
    const optimizedSdp = offer.sdp ? optimizeOpusSdp(offer.sdp, bitrate) : '';
    const finalOffer: RTCSessionDescriptionInit = { type: offer.type, sdp: optimizedSdp };
    await this.pc.setLocalDescription(finalOffer);
    return { type: finalOffer.type || 'offer', sdp: finalOffer.sdp || '' };
  }

  async setRemoteOfferAndCreateAnswer(offer: { type: string; sdp: string }): Promise<{ type: string; sdp: string }> {
    if (!this.pc) throw new Error('PeerConnection is not initialized');
    await this.pc.setRemoteDescription(new RTCSessionDescription({ type: offer.type as RTCSdpType, sdp: offer.sdp }));
    this.remoteDescriptionSet = true;
    await this.flushPendingCandidates();

    const answer = await this.pc.createAnswer();
    const bitrate = getAdaptiveTargetBitrate(getEffectiveNetworkType(), this.adaptiveBitrate);
    const optimizedSdp = answer.sdp ? optimizeOpusSdp(answer.sdp, bitrate) : '';
    const finalAnswer: RTCSessionDescriptionInit = { type: answer.type, sdp: optimizedSdp };
    await this.pc.setLocalDescription(finalAnswer);
    return { type: finalAnswer.type || 'answer', sdp: finalAnswer.sdp || '' };
  }

  async setRemoteAnswer(answer: { type: string; sdp: string }): Promise<void> {
    if (!this.pc || this.pc.signalingState === 'closed') return;
    if (this.pc.currentRemoteDescription) return;
    await this.pc.setRemoteDescription(new RTCSessionDescription({ type: answer.type as RTCSdpType, sdp: answer.sdp }));
    this.remoteDescriptionSet = true;
    await this.flushPendingCandidates();
  }

  async addRemoteIceCandidate(candidate: RTCIceCandidateInit): Promise<void> {
    if (!this.pc || this.pc.signalingState === 'closed') return;
    if (!this.remoteDescriptionSet) {
      this.pendingRemoteCandidates.push(candidate);
      return;
    }
    try {
      await this.pc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch {
      // Ignore duplicate or late ICE candidates
    }
  }

  private async flushPendingCandidates() {
    if (!this.pc) return;
    const queued = [...this.pendingRemoteCandidates];
    this.pendingRemoteCandidates = [];
    for (const c of queued) {
      try {
        await this.pc.addIceCandidate(new RTCIceCandidate(c));
      } catch {
        // Ignore stale candidate
      }
    }
  }

  setMuted(muted: boolean) {
    if (!this.localStream) return;
    for (const track of this.localStream.getAudioTracks()) {
      track.enabled = !muted;
    }
  }

  async switchInputDevice(deviceId: string, settings: UserSettings): Promise<void> {
    if (!this.pc) return;
    const newStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: deviceId === 'default' ? undefined : { exact: deviceId },
        echoCancellation: settings.echoCancellation,
        noiseSuppression: settings.noiseSuppression,
        autoGainControl: settings.autoGainControl,
      },
      video: false,
    });
    const newTrack = newStream.getAudioTracks()[0];
    const sender = this.pc.getSenders().find((s) => s.track?.kind === 'audio');
    if (sender && newTrack) {
      await sender.replaceTrack(newTrack);
    }
    this.localStream?.getTracks().forEach((t) => t.stop());
    this.localStream = newStream;
  }

  private async applyDynamicSenderBitrate(targetBps: number) {
    if (!this.pc) return;
    const audioSender = this.pc.getSenders().find((s) => s.track?.kind === 'audio');
    if (!audioSender) return;
    try {
      const params = audioSender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      params.encodings[0].maxBitrate = targetBps;
      await audioSender.setParameters(params);
    } catch {
      // Some browsers restrict setParameters on audio senders
    }
  }

  private startStatsMonitor() {
    if (this.statsInterval !== null) {
      window.clearInterval(this.statsInterval);
    }
    this.prevBytesSent = 0;
    this.prevStatsTimestamp = 0;

    this.statsInterval = window.setInterval(async () => {
      if (!this.pc || this.pc.connectionState === 'closed') return;
      try {
        const stats = await this.pc.getStats();
        let rttMs = 0;
        let packetsLost = 0;
        let packetsReceived = 0;
        let jitterMs = 0;
        let bitrateKbps = 0;
        let codec = 'Opus 48kHz';

        stats.forEach((report) => {
          if (report.type === 'candidate-pair' && report.state === 'succeeded' && report.nominated) {
            if (typeof report.currentRoundTripTime === 'number') {
              rttMs = Math.round(report.currentRoundTripTime * 1000);
            }
          }
          if (report.type === 'inbound-rtp' && report.kind === 'audio') {
            packetsLost = Number(report.packetsLost || 0);
            packetsReceived = Number(report.packetsReceived || 0);
            if (typeof report.jitter === 'number') {
              jitterMs = Math.round(report.jitter * 1000);
            }
          }
          if (report.type === 'outbound-rtp' && report.kind === 'audio') {
            const bytes = Number(report.bytesSent || 0);
            const ts = Number(report.timestamp || 0);
            if (this.prevStatsTimestamp > 0 && ts > this.prevStatsTimestamp) {
              const deltaBytes = Math.max(0, bytes - this.prevBytesSent);
              const deltaSec = (ts - this.prevStatsTimestamp) / 1000;
              bitrateKbps = Math.round((deltaBytes * 8) / deltaSec / 1000);
            }
            this.prevBytesSent = bytes;
            this.prevStatsTimestamp = ts;
          }
          if (report.type === 'codec' && typeof report.mimeType === 'string' && report.mimeType.includes('audio/')) {
            codec = report.mimeType.replace('audio/', '').toUpperCase();
          }
        });

        const totalPackets = packetsLost + packetsReceived;
        const packetLossPct = totalPackets > 0 ? Number(((packetsLost / totalPackets) * 100).toFixed(1)) : 0;
        const networkType = getEffectiveNetworkType();

        let quality: NetworkQuality = 'good';
        if (!navigator.onLine) {
          quality = 'unavailable';
        } else if (this.pc.iceConnectionState === 'disconnected') {
          quality = 'reconnecting';
        } else if (rttMs > 280 || packetLossPct > 5 || jitterMs > 50) {
          quality = 'weak';
          if (this.adaptiveBitrate) void this.applyDynamicSenderBitrate(18000);
        } else if (rttMs > 0 && rttMs < 110 && packetLossPct < 1.2) {
          quality = 'excellent';
          if (this.adaptiveBitrate) {
            void this.applyDynamicSenderBitrate(getAdaptiveTargetBitrate(networkType, true));
          }
        } else {
          quality = 'good';
        }

        this.callbacks.onStatsUpdate({
          rttMs,
          packetLossPct,
          jitterMs,
          bitrateKbps,
          codec,
          networkType,
          quality,
        });
      } catch {
        // Ignore transient getStats errors
      }
    }, 2500);
  }

  getLocalStream(): MediaStream | null {
    return this.localStream;
  }

  cleanup() {
    if (this.statsInterval !== null) {
      window.clearInterval(this.statsInterval);
      this.statsInterval = null;
    }
    if (this.dataChannel) {
      try {
        this.dataChannel.close();
      } catch {
        // Ignore
      }
      this.dataChannel = null;
    }
    if (this.pc) {
      try {
        this.pc.ontrack = null;
        this.pc.onicecandidate = null;
        this.pc.onconnectionstatechange = null;
        this.pc.oniceconnectionstatechange = null;
        this.pc.close();
      } catch {
        // Ignore
      }
      this.pc = null;
    }
    if (this.localStream) {
      this.localStream.getTracks().forEach((track) => track.stop());
      this.localStream = null;
    }
    this.remoteStream = null;
    this.pendingRemoteCandidates = [];
    this.remoteDescriptionSet = false;
  }
}
