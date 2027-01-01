import { FLAP_ANGLES_DEG } from './physics';
import { AircraftState } from './types';

export class FlightHUD {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;

  private barThr = document.getElementById('bar-thr') as HTMLDivElement;
  private valThr = document.getElementById('val-thr') as HTMLSpanElement;
  private valFlaps = document.getElementById('val-flaps') as HTMLSpanElement;
  private valGear = document.getElementById('val-gear') as HTMLSpanElement;
  private valSpoiler = document.getElementById('val-spoiler') as HTMLSpanElement;
  private valBrake = document.getElementById('val-brake') as HTMLSpanElement;
  private valRev = document.getElementById('val-rev') as HTMLSpanElement;
  private warningBanner = document.getElementById('warning-banner') as HTMLDivElement;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.resize();
  }

  public resize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = window.innerWidth * dpr;
    this.canvas.height = window.innerHeight * dpr;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  public render(state: AircraftState): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const cx = w / 2;
    const cy = h / 2;
    const ctx = this.ctx;

    ctx.clearRect(0, 0, w, h);

    // Update DOM systems panel
    const thrPct = Math.round(state.throttle * 100);
    this.barThr.style.width = `${thrPct}%`;
    this.valThr.textContent = `${thrPct}%`;

    this.valFlaps.textContent = `${FLAP_ANGLES_DEG[state.flapsIndex]}°`;
    this.valFlaps.className = `sys-badge ${state.flapsIndex > 0 ? 'active' : ''}`;

    this.valGear.textContent = state.gearDown ? 'DOWN' : 'UP';
    this.valGear.className = `sys-badge ${state.gearDown ? 'ok' : 'warn'}`;

    this.valSpoiler.textContent = state.spoilersDeployed ? 'ARM/OUT' : 'RET';
    this.valSpoiler.className = `sys-badge ${state.spoilersDeployed ? 'active' : ''}`;

    this.valBrake.textContent = state.brakesActive ? 'ON' : 'OFF';
    this.valBrake.className = `sys-badge ${state.brakesActive ? 'warn' : ''}`;

    this.valRev.textContent = state.reverseThrust ? 'ACTIVE' : 'OFF';
    this.valRev.className = `sys-badge ${state.reverseThrust ? 'warn' : ''}`;

    // Warning banner
    if (state.pullUpWarning) {
      this.warningBanner.textContent = 'PULL UP — SINK RATE';
      this.warningBanner.className = '';
    } else if (state.stallWarning) {
      this.warningBanner.textContent = 'STALL WARNING — INCREASE AIRSPEED';
      this.warningBanner.className = '';
    } else if (state.gearWarning) {
      this.warningBanner.textContent = 'TOO LOW — GEAR UP [PRESS G]';
      this.warningBanner.className = 'caution';
    } else {
      this.warningBanner.className = 'hidden';
    }

    // Draw Pitch Ladder & Artificial Horizon
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, 145, 0, Math.PI * 2);
    ctx.clip();

    ctx.translate(cx, cy);
    ctx.rotate(-state.roll);
    const pitchPx = (state.pitch * 180) / Math.PI * 4.2;
    ctx.translate(0, pitchPx);

    ctx.strokeStyle = 'rgba(56, 239, 175, 0.78)';
    ctx.fillStyle = 'rgba(56, 239, 175, 0.85)';
    ctx.font = 'bold 11px "JetBrains Mono", monospace';
    ctx.lineWidth = 1.6;

    // Horizon line
    ctx.beginPath();
    ctx.moveTo(-140, 0);
    ctx.lineTo(-26, 0);
    ctx.moveTo(26, 0);
    ctx.lineTo(140, 0);
    ctx.stroke();

    // Pitch rungs every 5 deg
    for (let deg = -20; deg <= 20; deg += 5) {
      if (deg === 0) continue;
      const y = -deg * 4.2;
      ctx.beginPath();
      if (deg < 0) ctx.setLineDash([5, 4]);
      else ctx.setLineDash([]);
      ctx.moveTo(-48, y);
      ctx.lineTo(-18, y);
      ctx.moveTo(18, y);
      ctx.lineTo(48, y);
      ctx.stroke();
      ctx.fillText(`${deg}`, 54, y + 4);
    }
    ctx.setLineDash([]);
    ctx.restore();

    // Center aircraft boresight symbol
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(cx - 22, cy);
    ctx.lineTo(cx - 7, cy);
    ctx.lineTo(cx, cy + 7);
    ctx.lineTo(cx + 7, cy);
    ctx.lineTo(cx + 22, cy);
    ctx.stroke();

    // Airspeed Box (Left)
    this.drawTapeBox(ctx, cx - 215, cy - 22, 84, 44, `${Math.round(state.airspeedKts)}`, 'IAS KT', state.stallWarning ? '#f87171' : '#38efaf');

    // Altitude & VSI Box (Right)
    const altFt = Math.round(state.altitudeAglM * 3.28084);
    this.drawTapeBox(ctx, cx + 131, cy - 22, 92, 44, `${altFt}`, 'AGL FT', '#38efaf');

    ctx.fillStyle = state.verticalSpeedFpm < -850 ? '#f87171' : '#a5f3fc';
    ctx.font = 'bold 12px "JetBrains Mono", monospace';
    ctx.textAlign = 'left';
    const fpmSign = state.verticalSpeedFpm >= 0 ? '+' : '';
    ctx.fillText(`VSI ${fpmSign}${Math.round(state.verticalSpeedFpm)} fpm`, cx + 131, cy + 40);

    // Heading Tape (Top Center)
    const hdgDeg = ((Math.round(((-state.yaw * 180) / Math.PI + 280) % 360)) + 360) % 360;
    this.drawTapeBox(ctx, cx - 40, 22, 80, 30, `${String(hdgDeg).padStart(3, '0')}°`, 'HDG', '#7dd3fc');

    // ILS Localizer & Glide Slope Bars
    if (!state.onGround && state.z > -100) {
      // Localizer (bottom of reticle)
      ctx.strokeStyle = 'rgba(255,255,255,0.28)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(cx - 70, cy + 122);
      ctx.lineTo(cx + 70, cy + 122);
      ctx.stroke();

      const locX = cx + state.ilsLocalizer * 65;
      ctx.fillStyle = '#e879f9';
      ctx.beginPath();
      ctx.arc(locX, cy + 122, 5, 0, Math.PI * 2);
      ctx.fill();

      // Glide slope (right of reticle)
      ctx.beginPath();
      ctx.moveTo(cx + 118, cy - 60);
      ctx.lineTo(cx + 118, cy + 60);
      ctx.stroke();

      const gsY = cy + state.ilsGlideSlope * 55;
      ctx.beginPath();
      ctx.arc(cx + 118, gsY, 5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private drawTapeBox(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    value: string,
    label: string,
    accent: string
  ): void {
    ctx.fillStyle = 'rgba(6, 12, 22, 0.72)';
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 8);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = accent;
    ctx.font = 'bold 18px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(value, x + w / 2, y + h / 2 + 5);

    ctx.fillStyle = 'rgba(180, 210, 240, 0.75)';
    ctx.font = 'bold 10px "JetBrains Mono", monospace';
    ctx.fillText(label, x + w / 2, y - 5);
  }
}
