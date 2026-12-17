/**
 * Reads DeviceOrientationEvent roll tilt in degrees relative to current screen orientation.
 * Handles iOS DeviceOrientationEvent.requestPermission() explicitly via button tap.
 */
export class HorizonSensor {
  constructor() {
    this.status = 'idle'; // 'idle' | 'needs-permission' | 'pending' | 'active' | 'denied' | 'unavailable'
    this.tiltDeg = null;
    this.message = 'Sin sensor de orientación';
    this._smoothedTilt = null;
    this._timeoutId = null;
    this._onUpdate = null;
    this._boundHandler = this._handleOrientation.bind(this);
  }

  static requiresPermissionPrompt() {
    return (
      typeof window !== 'undefined' &&
      typeof window.DeviceOrientationEvent !== 'undefined' &&
      typeof window.DeviceOrientationEvent.requestPermission === 'function'
    );
  }

  start(onUpdate) {
    this._onUpdate = onUpdate || null;
    this.stop();

    if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) {
      this.status = 'unavailable';
      this.message = 'Sensor no disponible';
      this._emit();
      return;
    }

    if (HorizonSensor.requiresPermissionPrompt()) {
      this.status = 'needs-permission';
      this.message = 'Pulsa "Activar nivel" (iOS)';
      this._emit();
      return;
    }

    this._attachListener();
  }

  async requestPermission() {
    if (!HorizonSensor.requiresPermissionPrompt()) {
      this._attachListener();
      return true;
    }

    try {
      const response = await window.DeviceOrientationEvent.requestPermission();
      if (response === 'granted') {
        this._attachListener();
        return true;
      }
      this.status = 'denied';
      this.message = 'Permiso de orientación denegado';
      this._emit();
      return false;
    } catch (_err) {
      this.status = 'unavailable';
      this.message = 'No se pudo activar el nivel';
      this._emit();
      return false;
    }
  }

  stop() {
    if (typeof window !== 'undefined') {
      window.removeEventListener('deviceorientation', this._boundHandler);
    }
    if (this._timeoutId !== null) {
      clearTimeout(this._timeoutId);
      this._timeoutId = null;
    }
  }

  getState() {
    return {
      status: this.status,
      tiltDeg: this.tiltDeg,
      message: this.message,
    };
  }

  _attachListener() {
    this.status = 'pending';
    this.message = 'Leyendo sensor…';
    this._smoothedTilt = null;
    window.addEventListener('deviceorientation', this._boundHandler, { passive: true });

    this._timeoutId = window.setTimeout(() => {
      if (this.status === 'pending') {
        this.status = 'unavailable';
        this.tiltDeg = null;
        this.message = 'Sin sensor de orientación';
        this._emit();
      }
    }, 1500);
    this._emit();
  }

  _handleOrientation(event) {
    if (typeof event.beta !== 'number' || typeof event.gamma !== 'number') {
      return;
    }

    if (this._timeoutId !== null) {
      clearTimeout(this._timeoutId);
      this._timeoutId = null;
    }

    const betaRad = (event.beta * Math.PI) / 180;
    const gammaRad = (event.gamma * Math.PI) / 180;

    // Gravity projection onto device screen plane
    let ux = -Math.cos(betaRad) * Math.sin(gammaRad);
    let uy = Math.sin(betaRad);

    const angle = window.screen?.orientation?.angle ?? window.orientation ?? 0;
    if (angle === 90) {
      [ux, uy] = [-uy, ux];
    } else if (angle === -90 || angle === 270) {
      [ux, uy] = [uy, -ux];
    } else if (angle === 180) {
      [ux, uy] = [-ux, -uy];
    }

    // Ignore tilt reading if phone is lying almost flat on a table
    const inPlaneMag = Math.hypot(ux, uy);
    let rawDeg = 0;
    if (inPlaneMag > 0.15) {
      rawDeg = Math.atan2(ux, uy) * (180 / Math.PI);
    }

    if (this._smoothedTilt === null) {
      this._smoothedTilt = rawDeg;
    } else {
      this._smoothedTilt = this._smoothedTilt * 0.75 + rawDeg * 0.25;
    }

    this.status = 'active';
    this.tiltDeg = this._smoothedTilt;
    this.message = `${Math.abs(this.tiltDeg).toFixed(1)}°`;
    this._emit();
  }

  _emit() {
    if (this._onUpdate) {
      this._onUpdate(this.getState());
    }
  }
}
