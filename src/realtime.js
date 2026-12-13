export class RealtimeVoiceClient {
  constructor(callbacks = {}) {
    this.callbacks = callbacks;
    this.url = window.CSWEB_REALTIME_URL || "wss://csweb-realtime.onrender.com/ws";
    this.ws = null;
    this.connectPromise = null;
    this.retryTimer = 0;
    this.retryDelay = 2000;
    this.pingTimer = 0;
    this.manualClose = false;
    this.roomIntent = null;
    this.room = null;
    this.selfId = null;
    this.iceServers = [{ urls: "stun:stun.l.google.com:19302" }];
    this.peers = new Map();
    this.localStream = null;
    this.localTrack = null;
    this.micEnabled = false;
    this.speakerEnabled = true;
    this.audioRoot = document.getElementById("remote-audio-container");
  }

  emit(name, value) {
    const callback = this.callbacks[name];
    if (typeof callback === "function") callback(value);
  }

  async connect() {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) return true;
    if (this.connectPromise) return this.connectPromise;
    this.manualClose = false;
    this.emit("status", "در حال اتصال به سرور آنلاین…");

    this.connectPromise = new Promise((resolve, reject) => {
      let settled = false;
      let socket;
      try {
        socket = new WebSocket(this.url);
      } catch {
        this.connectPromise = null;
        reject(new Error("نشانی سرور آنلاین معتبر نیست"));
        return;
      }
      this.ws = socket;
      socket.addEventListener("open", () => {
        settled = true;
        this.retryDelay = 2000;
        this.startPing();
        this.emit("status", "به سرور آنلاین وصل شدی");
        if (this.roomIntent) {
          this.send({ type: "join_room", code: this.roomIntent.code, nickname: this.roomIntent.nickname });
        } else {
          this.send({ type: "list_rooms" });
        }
        this.connectPromise = null;
        resolve(true);
      }, { once: true });
      socket.addEventListener("message", (event) => {
        let message;
        try { message = JSON.parse(event.data); } catch { return; }
        this.handleMessage(message);
      });
      socket.addEventListener("error", () => {
        if (!settled) {
          settled = true;
          this.connectPromise = null;
          reject(new Error("اتصال به سرور برقرار نشد"));
        }
      });
      socket.addEventListener("close", () => {
        this.stopPing();
        if (this.ws === socket) this.ws = null;
        this.connectPromise = null;
        this.closePeers();
        this.setMicrophone(false).catch(() => {});
        this.emit("status", "اتصال قطع شد؛ میکروفون برای حفظ حریم خصوصی خاموش شد");
        if (!settled) {
          settled = true;
          reject(new Error("اتصال به سرور برقرار نشد"));
        }
        if (!this.manualClose && this.roomIntent) this.scheduleReconnect();
      });
    });
    return this.connectPromise;
  }

  scheduleReconnect() {
    if (this.retryTimer || this.manualClose || !this.roomIntent) return;
    const delay = this.retryDelay;
    this.retryDelay = Math.min(30000, Math.round(this.retryDelay * 1.7));
    this.retryTimer = window.setTimeout(async () => {
      this.retryTimer = 0;
      try { await this.connect(); }
      catch { this.emit("status", "سرور هنوز پاسخ نمی‌دهد؛ اتصال دوباره امتحان می‌شود"); this.scheduleReconnect(); }
    }, delay);
  }

  startPing() {
    this.stopPing();
    this.pingTimer = window.setInterval(() => this.send({ type: "ping" }), 18000);
  }

  stopPing() {
    if (this.pingTimer) window.clearInterval(this.pingTimer);
    this.pingTimer = 0;
  }

  send(payload) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    try {
      this.ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  async createRoom(name, nickname) {
    this.currentNickname = String(nickname || "").trim().slice(0, 20);
    await this.connect();
    this.send({
      type: "create_room",
      name: String(name || "").trim().slice(0, 32),
      nickname: String(nickname || "").trim().slice(0, 20)
    });
  }

  async joinRoom(code, nickname) {
    this.currentNickname = String(nickname || "").trim().slice(0, 20);
    await this.connect();
    this.send({
      type: "join_room",
      code: String(code || "").trim().toUpperCase().slice(0, 6),
      nickname: String(nickname || "").trim().slice(0, 20)
    });
  }

  refreshRooms() {
    this.send({ type: "list_rooms" });
  }

  async setMicrophone(enabled) {
    if (!enabled) {
      this.micEnabled = false;
      const senders = [...this.peers.values()].map((peer) => peer.sender).filter(Boolean);
      await Promise.all(senders.map((sender) => sender.replaceTrack(null).catch(() => {})));
      this.localStream?.getTracks().forEach((track) => track.stop());
      this.localStream = null;
      this.localTrack = null;
      this.send({ type: "set_mic", muted: true });
      this.emit("mic", false);
      return false;
    }

    if (!this.room) throw new Error("اول وارد یک اتاق شو");
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("مرورگر اجازه دسترسی به میکروفون را نمی‌دهد");
    try {
      this.localStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false
      });
      this.localTrack = this.localStream.getAudioTracks()[0] || null;
      if (!this.localTrack) throw new Error("ورودی صوتی پیدا نشد");
      this.localTrack.enabled = true;
      this.micEnabled = true;
      await Promise.all([...this.peers.values()].map((peer) => peer.sender?.replaceTrack(this.localTrack).catch(() => {})));
      this.send({ type: "set_mic", muted: false });
      this.emit("mic", true);
      this.emit("status", "میکروفون روشن است؛ صدای تو فقط به اعضای همین اتاق می‌رود");
      this.localTrack.onended = () => { this.setMicrophone(false).catch(() => {}); };
      return true;
    } catch (error) {
      this.localStream?.getTracks().forEach((track) => track.stop());
      this.localStream = null;
      this.localTrack = null;
      this.micEnabled = false;
      this.emit("mic", false);
      throw error;
    }
  }

  setSpeaker(enabled) {
    this.speakerEnabled = Boolean(enabled);
    for (const peer of this.peers.values()) {
      if (peer.audio) {
        peer.audio.muted = !this.speakerEnabled;
        if (this.speakerEnabled) peer.audio.play().catch(() => {});
      }
    }
    this.emit("speaker", this.speakerEnabled);
  }

  handleMessage(message) {
    switch (message.type) {
      case "connected":
        if (!this.roomIntent) this.emit("rooms", message.rooms || []);
        return;
      case "rooms_list":
        this.emit("rooms", Array.isArray(message.rooms) ? message.rooms : []);
        return;
      case "room_joined":
        this.selfId = message.selfId;
        this.room = message.room;
        this.iceServers = Array.isArray(message.iceServers) ? message.iceServers : this.iceServers;
        this.roomIntent = { code: message.room.code, nickname: this.currentNickname || "" };
        this.closePeers();
        this.emit("room", this.room);
        for (const player of this.room.players || []) {
          if (player.id !== this.selfId) this.createPeer(player.id);
        }
        if (this.micEnabled) this.send({ type: "set_mic", muted: false });
        this.emit("mic", this.micEnabled);
        this.emit("status", "وارد اتاق شدی؛ برای صحبت میکروفون را روشن کن");
        return;
      case "room_updated":
        this.room = message.room;
        this.emit("room", this.room);
        return;
      case "player_joined":
        if (message.player?.id) {
          this.createPeer(message.player.id);
          this.emit("notice", message.player.nickname + " وارد اتاق شد");
        }
        return;
      case "player_left":
        this.removePeer(message.playerId);
        this.emit("notice", (message.nickname || "یک بازیکن") + " از اتاق خارج شد");
        return;
      case "player_updated":
        if (this.room && message.player) {
          const index = this.room.players.findIndex((player) => player.id === message.player.id);
          if (index >= 0) this.room.players[index] = message.player;
          this.emit("room", this.room);
        }
        return;
      case "signal":
        this.handleSignal(message.from, message.payload).catch(() => {});
        return;
      case "room_left":
        this.room = null;
        this.roomIntent = null;
        this.closePeers();
        this.setMicrophone(false).catch(() => {});
        this.emit("room", null);
        this.emit("mic", false);
        this.emit("status", "از اتاق خارج شدی");
        return;
      case "error":
        this.emit("error", message.message || "خطای ناشناخته سرور");
        if ((message.code === "ROOM_NOT_FOUND" || message.code === "ROOM_FULL") && this.roomIntent) {
          this.roomIntent = null;
          this.room = null;
          this.closePeers();
          this.emit("room", null);
        }
        return;
      case "server_restarting":
        this.emit("status", message.message || "سرور در حال راه‌اندازی دوباره است");
        return;
      default:
        return;
    }
  }

  createPeer(peerId) {
    if (!peerId || peerId === this.selfId || this.peers.has(peerId)) return this.peers.get(peerId);
    let pc;
    try {
      pc = new RTCPeerConnection({ iceServers: this.iceServers });
    } catch {
      this.emit("error", "مرورگر از ارتباط صوتی WebRTC پشتیبانی نمی‌کند");
      return null;
    }
    const transceiver = pc.addTransceiver("audio", { direction: "sendrecv" });
    const peer = { pc, sender: transceiver.sender, candidates: [], audio: null };
    this.peers.set(peerId, peer);

    pc.onicecandidate = (event) => {
      if (event.candidate) this.send({
        type: "signal",
        target: peerId,
        payload: { candidate: event.candidate.toJSON() }
      });
    };
    pc.ontrack = (event) => {
      const stream = event.streams?.[0] || new MediaStream([event.track]);
      if (!peer.audio) {
        const audio = document.createElement("audio");
        audio.autoplay = true;
        audio.playsInline = true;
        audio.muted = !this.speakerEnabled;
        audio.dataset.peerId = peerId;
        this.audioRoot?.appendChild(audio);
        peer.audio = audio;
      }
      peer.audio.srcObject = stream;
      peer.audio.play().catch(() => this.emit("status", "برای فعال‌شدن صدای دیگران یک بار روی صفحه لمس کن"));
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed") this.emit("notice", "ارتباط صوتی با یکی از اعضا برقرار نشد");
      if (pc.connectionState === "connected") this.emit("status", "ارتباط صوتی اتاق فعال است");
    };
    if (this.localTrack && this.micEnabled) transceiver.sender.replaceTrack(this.localTrack).catch(() => {});
    if (this.selfId.localeCompare(peerId) < 0) {
      pc.onnegotiationneeded = async () => {
        if (pc.signalingState !== "stable") return;
        try {
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          this.send({ type: "signal", target: peerId, payload: { description: pc.localDescription.toJSON() } });
        } catch {
          this.emit("notice", "آماده‌سازی ارتباط صوتی کامل نشد");
        }
      };
    }
    return peer;
  }

  async handleSignal(peerId, payload) {
    const peer = this.createPeer(peerId);
    if (!peer || !payload) return;
    const pc = peer.pc;
    if (payload.description) {
      await pc.setRemoteDescription(payload.description);
      while (peer.candidates.length) {
        const candidate = peer.candidates.shift();
        await pc.addIceCandidate(candidate).catch(() => {});
      }
      if (payload.description.type === "offer") {
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        this.send({ type: "signal", target: peerId, payload: { description: pc.localDescription.toJSON() } });
      }
    } else if (payload.candidate) {
      if (!pc.remoteDescription) peer.candidates.push(payload.candidate);
      else await pc.addIceCandidate(payload.candidate).catch(() => {});
    }
  }

  removePeer(peerId) {
    const peer = this.peers.get(peerId);
    if (!peer) return;
    try { peer.pc.close(); } catch {}
    if (peer.audio) {
      peer.audio.srcObject = null;
      peer.audio.remove();
    }
    this.peers.delete(peerId);
  }

  closePeers() {
    for (const peerId of [...this.peers.keys()]) this.removePeer(peerId);
  }

  async leaveRoom() {
    this.roomIntent = null;
    if (this.retryTimer) window.clearTimeout(this.retryTimer);
    this.retryTimer = 0;
    this.send({ type: "leave_room" });
    this.closePeers();
    await this.setMicrophone(false).catch(() => {});
    this.room = null;
    this.emit("room", null);
    this.emit("mic", false);
    this.emit("status", "از اتاق خارج شدی");
  }

  async close() {
    this.manualClose = true;
    this.roomIntent = null;
    if (this.retryTimer) window.clearTimeout(this.retryTimer);
    this.retryTimer = 0;
    await this.leaveRoom();
    this.stopPing();
    if (this.ws) {
      const socket = this.ws;
      this.ws = null;
      socket.close(1000, "Client closed");
    }
  }
}
