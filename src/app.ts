import { Soundscape } from './audio/soundscape';
import { DayClock } from './atmosphere/clock';
import { Sky, type SkyExperiment } from './atmosphere/sky';
import { keyLight, sunDirection } from './atmosphere/sun';
import type { Preset } from './config/presets';
import { FAINTING } from './config/fainting';
import { COMPASS, RELICS } from './config/relics';
import { WRECK } from './config/wreck';
import { SNAKES } from './config/wildlife';
import { START_TIME_OF_DAY, WORLD } from './config/world';
import type { Benchmark } from './bench/benchmark';
import { CanvasContext } from './gpu/context';
import { Profiler } from './gpu/profiler';
import { skyExperiment } from './neural/sky-mlp';
import { createRenderTargets, destroyRenderTargets, type RenderTargets } from './gpu/resources';
import { Controls } from './input/controls';
import { RUN_PUSH } from './input/stick';
import { Camera, FOV } from './player/camera';
import { HeadMotion, MAX_FOV_KICK } from './player/animation';
import { bearingTo, dialAngle, Needle } from './player/compass';
import { EYE_HEIGHT, PACE, Walker } from './player/controller';
import { LeftArm, type ArmPose, type Item } from './player/left-arm';
import { findStart, spawnCenter, viewpoint } from './player/spawn';
import { faintingPose } from './player/fainting';
import { wakingPose } from './player/waking';
import { AirPass } from './render/air.pass';
import { AoPass } from './render/ao.pass';
import { ArmPass } from './render/arm.pass';
import { GBufferPass } from './render/gbuffer.pass';
import { LightingPass } from './render/lighting.pass';
import { ParticlesPass } from './render/particles.pass';
import type { Pass } from './render/pass';
import { BloomPass } from './render/post/bloom.pass';
import { ExposurePass } from './render/post/exposure.pass';
import { jitterOffset } from './render/post/jitter';
import { TaaPass } from './render/post/taa.pass';
import { TonemapPass } from './render/post/tonemap.pass';
import { ShadowsPass } from './render/shadows.pass';
import { WildlifePass } from './render/wildlife.pass';
import { BookView } from './ui/book';
import { bookHint, Hint, relicHint, watchHint } from './ui/hint';
import { TouchControls } from './ui/touch';
import { Eagles } from './wildlife/eagles';
import { Snakes } from './wildlife/snakes';
import { DetailNoise } from './world/detail';
import { FootprintMap, Footsteps } from './world/footprints';
import { mountainRanges } from './world/mountains';
import { Book, layBook } from './world/book';
import { Relics, scatterRelics } from './world/relics';
import { clearOfSites, nearestSite, SITE_KINDS, terrainHeight, waterDepth } from './world/sites';
import { Structures } from './world/structures';
import { Terrain } from './world/terrain';
import { rng } from './world/builders/shared';
import { Wake } from './world/wake';
import { gustAt } from './world/wind';
import { layCrash, type Crash } from './world/wreck';
import { mat4 } from 'wgpu-matrix';

const FRAME_FLOATS = 92; // `Frame` struct in shaders/common/frame.wgsl
/** Reading the watch or the compass: how far the head drops and how much the view narrows on it, in radians. */
const GLANCE_NOD = 0.2;
const GLANCE_ZOOM = 0.08;
/** Share of the previous frames kept by temporal anti-aliasing. */
const HISTORY_WEIGHT = 0.9;
/** In development, `?site=tower` (or camp, cave, oasis) starts the walk this many meters from the nearest one (`&near=20` for another distance). */
const VISIT_DISTANCE = 45;
/** How fast the camera pans behind the start screen, in radians per second. */
const IDLE_TURN_SPEED = 0.03;

/** Owns the frame loop: update (CPU) -> compute -> render. */
export class App {
  /** The time of day: set and paused from the wristwatch (and from the dev GUI). */
  private readonly clock = new DayClock(START_TIME_OF_DAY);

  private readonly context: CanvasContext;
  private readonly profiler: Profiler;
  private readonly controls: Controls;
  private readonly camera = new Camera();
  private readonly walker: Walker;
  private readonly head = new HeadMotion();
  private readonly leftArm = new LeftArm();
  /** What the player asked to see: the watch from one press of T to the next, the compass from one click to the next. */
  private held: Item | null = null;
  /** The forearm, placed in view space; null while it hangs out of sight. */
  private armPose: ArmPose | null = null;
  private readonly arm: ArmPass;
  private hint?: Hint;
  /** The stick and buttons of a touch screen; absent where there are keys and a mouse. */
  private touch?: TouchControls;
  /** The golden relics of this walk, the needle that points to the nearest and the seconds the news of a find stays up. */
  private readonly relics: Relics;
  private readonly needle = new Needle();
  private newsLeft = 0;
  /** The wreck the walk begins at and the survivor beside it. */
  private readonly crash: Crash;
  /** The book by the luggage, and the view of it open once picked up. */
  private readonly book: Book;
  private bookView?: BookView;
  /** Seconds since the survivor began to come to; null before that and once they are on their feet. */
  private wakingTime: number | null = null;
  /** In development the walk can begin awake (`?awake`), or hold the wake-up at one of its seconds (`?wake=4.5`). */
  private awake = false;
  private readonly wakingHeld: number | null = null;
  /** Seconds since the last relic was found and the survivor began to pass out; null before that. */
  private faintingTime: number | null = null;
  /** Set by the page: how much of the view the white has taken as the survivor passes out (0..1), and the end of the walk. */
  onFaint?: (white: number) => void;
  onEnd?: () => void;
  private readonly tonemap: TonemapPass;
  /** Created when the player enters: browsers only allow sound after a gesture. */
  private sound?: Soundscape;
  private readonly terrain: Terrain;
  private readonly structures: Structures;
  private readonly sky: Sky;
  private readonly detail: DetailNoise;
  private readonly footprints: FootprintMap;
  private readonly footsteps: Footsteps;
  private readonly wake = new Wake();
  private readonly shadows: ShadowsPass;
  private readonly wildlife: WildlifePass;
  private readonly eagles: Eagles;
  private readonly snakes: Snakes;
  private readonly passes: Pass[];
  private readonly frameBuffer: GPUBuffer;
  private readonly frameData = new Float32Array(FRAME_FLOATS);
  private readonly abort = new AbortController();
  private readonly motionScale = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0.25 : 1;
  private targets?: RenderTargets;
  private playing = false;
  /** Frame rate and GPU time per pass; hidden unless turned on. */
  private readonly statsPanel = document.createElement('pre');
  private gui?: { destroy(): void };
  private raf = 0;
  private lastTime = 0;
  private time = 0;
  private frameIndex = 0;
  private previousViewProj = mat4.identity();
  private previousCamera = [0, 0, 0];
  private historyValid = false;
  private sun = sunDirection(START_TIME_OF_DAY);
  private frames = 0;
  private lastReport = 0;
  /** Where the benchmark camera starts turning from, and the last GPU reading it was given. */
  private readonly benchYaw: number = 0;
  private benchReadings = 0;

  constructor(
    canvas: HTMLCanvasElement,
    private readonly device: GPUDevice,
    private readonly ui: HTMLElement,
    /** Graphics quality; can be swapped while running. */
    public preset: Preset,
    /** A benchmark run (`?bench`): same start, same time of day and a fixed camera turn on every run. */
    private readonly bench?: Benchmark,
    /** The sky MLP for `?neural=sky|sky-workgroup` (loadSkyMlp). */
    skyMlp?: SkyExperiment['mlp'],
  ) {
    this.context = new CanvasContext(canvas, device);
    this.profiler = new Profiler(device);
    this.controls = new Controls(canvas);
    this.terrain = new Terrain(device, WORLD);
    this.structures = new Structures(device, WORLD);
    this.frameBuffer = device.createBuffer({
      label: 'frame uniforms',
      size: this.frameData.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.sky = new Sky(device, this.frameBuffer, skyExperiment(location.search, this.profiler, skyMlp));
    this.detail = new DetailNoise(device);
    this.footprints = new FootprintMap(device);
    this.shadows = new ShadowsPass(this.terrain, this.structures);
    this.arm = new ArmPass(this.detail);
    this.wildlife = new WildlifePass(this.shadows, this.detail, mountainRanges(WORLD.seed));
    this.eagles = new Eagles(WORLD.seed, this.groundAt);
    const exposure = new ExposurePass();
    const air = new AirPass(this.terrain, this.sky, this.shadows, this.detail);
    this.tonemap = new TonemapPass(this.context.format, exposure);
    this.passes = [
      this.shadows,
      new GBufferPass(this.terrain, this.sky, this.detail, this.footprints, this.structures),
      this.wildlife,
      this.arm,
      new AoPass(),
      air,
      new LightingPass(this.sky, this.shadows, this.detail, air),
      new ParticlesPass(this.terrain, this.sky, this.shadows, this.detail),
      new TaaPass(this.arm),
      new BloomPass(),
      exposure,
      this.tonemap,
    ];
    // The walk begins somewhere different every time, on high ground clear of any structure:
    // beside the wreck of the plane that came down there.
    const clear = (x: number, z: number) => clearOfSites(x, z, WORLD);
    const random = bench ? rng(WORLD.seed) : Math.random;
    const sun = sunDirection(START_TIME_OF_DAY);
    this.crash = layCrash(findStart(this.groundAt, ...spawnCenter(random), clear), this.groundAt, clear, Math.atan2(sun[2], sun[0]));
    let start: [number, number] = [this.crash.survivor.x, this.crash.survivor.z];
    this.camera.yaw = this.crash.survivor.yaw;
    this.book = new Book(layBook(this.crash.wreck, this.groundAt));
    const query = new URLSearchParams(location.search);
    this.awake = bench !== undefined;
    if (import.meta.env.DEV) {
      // Anything that starts the walk elsewhere, or with something in hand, skips the wake-up.
      this.awake ||= ['awake', 'site', 'relic', 'snake', 'hold'].some((key) => query.has(key));
      if (query.has('wake')) this.wakingHeld = Number(query.get('wake')) || 0;
    }
    const visit = import.meta.env.DEV ? SITE_KINDS.find((kind) => kind === query.get('site')) : undefined;
    if (visit) {
      const site = nearestSite(...start, WORLD, visit);
      const view = viewpoint(site.x, site.z, site.angle, Number(query.get('near')) || VISIT_DISTANCE);
      start = [view.x, view.z];
      this.camera.yaw = view.yaw;
    }
    this.relics = new Relics(scatterRelics(start, WORLD, random));
    // In development, `?found=7` begins with that many already found.
    if (import.meta.env.DEV) for (const relic of this.relics.all.slice(0, Number(query.get('found')) || 0)) relic.found = true;
    // In development, `?relic` starts the walk a few steps from one of them, facing it (`?relic=5`: the sixth).
    if (import.meta.env.DEV && query.has('relic')) {
      const relic = this.relics.all[Number(query.get('relic')) || 0];
      const view = viewpoint(relic.x, relic.z, 0, Number(query.get('near')) || 6);
      start = [view.x, view.z];
      this.camera.yaw = view.yaw;
    }
    this.walker = new Walker(...start, this.groundAt);
    this.snakes = new Snakes(SNAKES.length, random);
    // In development, `?snake` starts with one about to cross (`?snake=10`: that many meters before it passes).
    if (import.meta.env.DEV && query.has('snake')) this.snakes.send(start, this.camera.yaw, SNAKES.range - (Number(query.get('snake')) || 3));
    // In development, `?hold=compass` (or watch) starts with it in the hand.
    if (import.meta.env.DEV) this.held = (['watch', 'compass'] as const).find((item) => item === query.get('hold')) ?? null;
    this.camera.position = [...this.walker.position];
    this.footsteps = new Footsteps(this.walker);
    if (bench) {
      this.benchYaw = this.camera.yaw;
      this.clock.pauseLeft = Infinity; // the sun stays where it starts
    }
  }

  async init(): Promise<void> {
    for (const pass of this.passes) await pass.init(this.device);
    // The wreck is there from the first frame; without it the walk still goes on.
    await this.structures.put(WRECK.model, this.crash.wreck).catch((error: unknown) => console.warn(error));

    document.addEventListener(
      'visibilitychange',
      () => (document.hidden ? this.stop() : this.start()),
      { signal: this.abort.signal },
    );

    this.statsPanel.className = 'profiler';
    this.ui.append(this.statsPanel);
    this.hint = new Hint(this.ui);
    this.bookView = new BookView(this.ui);
    if (matchMedia('(pointer: coarse)').matches) this.touch = new TouchControls(this.ui, this.controls);

    if (import.meta.env.DEV) {
      const { GUI } = await import('lil-gui');
      const gui = new GUI({ title: 'Dunas (dev)' }).close(); // collapsed: a click opens it
      const clock = this.clock;
      const cycle = {
        get running() {
          return clock.running;
        },
        set running(on: boolean) {
          clock.pauseLeft = on ? 0 : Infinity; // no time limit here, unlike the pause of the watch
        },
      };
      gui.add(clock, 'timeOfDay', 0, 1, 0.001).name('hora do dia').listen();
      gui.add(cycle, 'running').name('ciclo do dia').listen();
      gui.add(this.camera, 'yaw', -Math.PI, Math.PI, 0.01).name('direção').listen();
      gui.add(this.camera, 'pitch', -1.5, 1.5, 0.01).name('inclinação').listen();
      this.gui = gui;
    }
  }

  start(): void {
    if (this.raf || document.hidden) return;
    this.lastTime = performance.now();
    this.raf = requestAnimationFrame(this.frame);
    this.sound?.resume();
  }

  stop(): void {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.sound?.pause();
  }

  showStats(visible: boolean): void {
    this.statsPanel.hidden = !visible;
  }

  /** Hands the camera to the player. Call it from a user gesture, so the mouse can be captured. */
  play(): void {
    if (!this.playing && !this.awake) this.wakingTime = 0;
    this.playing = true;
    // A touch screen looks around by dragging: a captured mouse would get in the way of the fingers.
    if (!this.touch) this.controls.lock();
    try {
      this.sound ??= new Soundscape();
    } catch {
      // No audio output available: the walk goes on in silence.
    }
  }

  destroy(): void {
    this.stop();
    this.abort.abort();
    this.controls.destroy();
    this.gui?.destroy();
    this.statsPanel.remove();
    this.hint?.remove();
    this.touch?.remove();
    this.bookView?.remove();
    for (const pass of this.passes) pass.destroy?.();
    if (this.targets) destroyRenderTargets(this.targets);
    this.terrain.destroy();
    this.structures.destroy();
    this.sky.destroy();
    this.detail.destroy();
    this.footprints.destroy();
    this.profiler.destroy();
    this.frameBuffer.destroy();
    this.sound?.destroy();
    this.context.destroy();
  }

  private readonly groundAt = (x: number, z: number) => terrainHeight(x, z, WORLD);

  private readonly frame = (now: number): void => {
    this.raf = requestAnimationFrame(this.frame);
    const frameMs = now - this.lastTime;
    const dt = Math.min(frameMs / 1000, 0.1);
    this.lastTime = now;

    const targets = this.update(dt);

    const encoder = this.device.createCommandEncoder();
    this.terrain.encodeCompute(encoder);
    this.sky.encodeCompute(encoder, this.sun, this.camera.position[1]);
    this.footprints.encode(encoder, this.walker.position[0], this.walker.position[2], dt);
    const frame = {
      frameBuffer: this.frameBuffer,
      targets,
      canvasView: this.context.currentView(),
      profiler: this.profiler,
      frameIndex: this.frameIndex,
      preset: this.preset,
    };
    for (const pass of this.passes) pass.encode(encoder, frame);
    this.profiler.resolve(encoder);
    this.device.queue.submit([encoder.finish()]);
    this.profiler.afterSubmit();
    this.frameIndex++;
    if (this.bench) {
      const fresh = this.profiler.readings !== this.benchReadings;
      this.benchReadings = this.profiler.readings;
      this.bench.step(frameMs, fresh ? this.profiler.timings : null);
    }

    this.report(now);
    // Out cold: the walk is over. Last in the frame, since the page tears this app down from it.
    if (this.faintingTime !== null && this.faintingTime >= FAINTING.length) this.onEnd?.();
  };

  /** CPU step: input, camera, sun, chunk streaming and the global uniform buffer. */
  private update(dt: number): RenderTargets {
    if (this.context.resize(this.preset.maxPixels) || !this.targets) {
      const { width, height } = this.context.canvas;
      if (this.targets) destroyRenderTargets(this.targets);
      this.targets = createRenderTargets(this.device, width, height);
      this.historyValid = false;
      for (const pass of this.passes) pass.resize?.(width, height);
    }
    const { width, height } = this.targets;

    this.time += dt * this.motionScale;
    this.clock.advance(dt, this.motionScale);

    const down = this.faintingTime !== null && this.passOut(dt);
    if (this.wakingTime !== null) this.comeTo(dt);
    else if (down) this.bookView?.show(false); // nothing is the player's any more
    else if (this.bookView?.open) this.read();
    else if (this.playing) this.move(dt);
    else if (this.bench) this.camera.yaw = this.benchYaw + this.bench.yawOffset;
    else this.camera.yaw += dt * IDLE_TURN_SPEED * this.motionScale; // slow pan behind the start screen
    this.newsLeft = Math.max(this.newsLeft - dt, 0);
    const near = this.playing && this.wakingTime === null && this.book.within(this.walker.position[0], this.walker.position[2]);
    const reading = this.bookView?.open ?? false;
    const touch = this.touch !== undefined;
    this.hint?.show(reading ? '' : watchHint(this.held === 'watch', this.clock.pauseLeft, touch) || relicHint(this.held === 'compass', this.relics.found, RELICS.count, this.newsLeft > 0, touch) || bookHint(near, touch));
    this.touch?.show({
      walking: this.playing && this.wakingTime === null && !down && !reading,
      watch: this.held === 'watch',
      compass: this.held === 'compass',
      paused: !this.clock.running,
      book: near || this.book.taken,
    });
    this.controls.endFrame();
    const [x, y, z] = this.camera.position;
    // The wind is heard as it is seen: louder when a gust reaches the player.
    if (this.frameIndex % 30 === 0) this.sound?.wind(gustAt(x, z, this.time, WORLD.wind));
    this.terrain.update(x, z);
    this.structures.update(x, z);
    // The animals: snakes cross the sand ahead of the player, eagles circle overhead.
    this.snakes.update(dt * this.motionScale, [x, z], this.camera.yaw, this.groundAt, (sx, sz) => clearOfSites(sx, sz, WORLD));
    const relicsInSight = this.relics.all.filter((relic) => !relic.found && Math.hypot(relic.x - x, relic.z - z) < RELICS.sight);
    this.wildlife.update(this.camera.position, this.eagles.around(x, z, this.time), this.snakes, relicsInSight, this.book.lying);

    this.sun = sunDirection(this.clock.timeOfDay);
    const light = keyLight(this.sun);
    // The arm, and in its palm the compass: its needle swings to the nearest relic still to be found.
    const pose = this.armPose;
    const hold = pose && mat4.multiply(this.camera.toWorld(), pose.forearm);
    if (pose?.item === 'compass') {
      const relic = this.relics.nearest(x, z);
      this.needle.update(dt, relic ? bearingTo([x, z], [relic.x, relic.z]) : null);
    }
    this.arm.update(
      pose && hold && { model: hold, item: pose.item, needle: dialAngle(this.needle.bearing, hold), lid: pose.open * COMPASS.lidAngle },
      light,
      this.previousViewProj,
    );
    this.shadows.update({
      cameraPos: this.camera.position,
      forward: this.camera.forward(),
      fovY: FOV + MAX_FOV_KICK, // the widest the view gets, so the cascades keep their size
      aspect: width / height,
      sun: light,
      resolution: this.preset.shadowResolution,
    });

    const jitter = jitterOffset(this.frameIndex, width, height);
    const viewProj = this.camera.viewProjection(width / height, jitter);
    const f = this.frameData;
    f.set(viewProj, 0);
    f.set(mat4.inverse(viewProj), 16);
    f.set([x, y, z, this.time], 32);
    f.set([...this.sun, this.clock.timeOfDay], 36);
    f.set([width, height, ...WORLD.wind], 40);
    f.set(this.previousViewProj, 44);
    const [px, py, pz] = this.previousCamera;
    f.set([x - px, y - py, z - pz, this.frameIndex % 64], 60);
    f.set([...jitter, this.historyValid ? HISTORY_WEIGHT : 0, dt], 64);
    f.set(this.structures.pools(x, z), 68);
    f.set(this.wake.rings, 76);
    this.previousViewProj = this.camera.viewProjection(width / height);
    this.previousCamera = [x, y, z];
    this.historyValid = true;
    this.device.queue.writeBuffer(this.frameBuffer, 0, f);
    return this.targets;
  }

  /** The survivor comes to beside the wreck: the eyes open on the sand and the body gets up. Nothing is the player's yet. */
  private comeTo(dt: number): void {
    const { camera, walker } = this;
    this.controls.consumeLook();
    this.wakingTime = this.wakingHeld ?? this.wakingTime! + dt;
    const pose = wakingPose(this.wakingTime, this.motionScale < 1);
    camera.yaw = this.crash.survivor.yaw + pose.turn;
    camera.pitch = pose.pitch;
    camera.roll = pose.roll;
    const [x, z] = [walker.position[0] + Math.cos(camera.yaw) * pose.aside, walker.position[2] + Math.sin(camera.yaw) * pose.aside];
    // On their feet the eyes are where the walker's are; lower down they follow the sand under the head.
    const standing = walker.position[1] - EYE_HEIGHT;
    const rise = Math.min(pose.height / EYE_HEIGHT, 1);
    camera.position = [x, standing + (this.groundAt(x, z) - standing) * (1 - rise) + pose.height, z];
    this.tonemap.see(pose);
    this.sound?.daze(1 - pose.hearing);
    if (pose.done) this.wakingTime = null;
  }

  /**
   * With the last relic found the survivor passes out: the view doubles and burns out to white
   * and the knees give. True once they are down.
   */
  private passOut(dt: number): boolean {
    this.faintingTime! += dt;
    const pose = faintingPose(this.faintingTime!, this.motionScale < 1);
    this.tonemap.see({ lids: 1, glow: 1, ...pose });
    this.sound?.daze(1 - pose.hearing);
    this.onFaint?.(pose.white);
    if (pose.fallen) {
      this.camera.position[1] = this.walker.position[1] - pose.sink;
      this.camera.roll = pose.roll;
    }
    return pose.fallen;
  }

  /** The book is open in the player's hands: they stand still until E closes it. */
  private read(): void {
    this.controls.consumeLook();
    if (this.controls.pressed('KeyE') || this.controls.pressed('Escape')) this.bookView?.show(false);
  }

  /** Moves the player, always on foot: the eyes follow the walker across the sand. */
  private move(dt: number): void {
    const { camera, controls, walker } = this;
    const [yaw, pitch] = [camera.yaw, camera.pitch];
    camera.look(controls);
    // On a phone the stick walks, and pushed to the rim it runs.
    const [pushSide, pushAhead] = controls.stick;
    walker.step(
      dt,
      {
        ahead: controls.axis('KeyS', 'KeyW') + pushAhead,
        side: controls.axis('KeyA', 'KeyD') + pushSide,
        yaw: camera.yaw,
        fast: controls.isDown('ShiftLeft') || controls.isDown('ShiftRight') || Math.hypot(pushSide, pushAhead) >= RUN_PUSH,
      },
      this.groundAt,
      this.structures.obstacles,
    );
    // Every step leaves its mark in the sand and makes its sound.
    const prints = this.footsteps.update(walker);
    this.footprints.add(prints);
    const speed = Math.hypot(...walker.velocity);
    for (const print of prints) {
      this.sound?.step(speed / PACE.fast);
      // A step in a pool sends a ring over the water.
      if (waterDepth(print.x, print.z, WORLD) > 0) this.wake.add(print.x, print.z, this.time);
    }

    // The head moves with the body, unless the visitor asked for less motion.
    const pose = this.head.update(dt, walker, camera.yaw, this.time);
    const steady = this.motionScale < 1;
    const [x, y, z] = walker.position;
    camera.position[0] = x + (steady ? 0 : Math.cos(camera.yaw) * pose.sway);
    camera.position[1] = y + (steady ? 0 : pose.lift);
    camera.position[2] = z + (steady ? 0 : Math.sin(camera.yaw) * pose.sway);
    camera.roll = steady ? 0 : pose.roll;

    // Walking up to a relic picks it up.
    if (this.relics.collect(x, z)) {
      this.sound?.chime();
      this.newsLeft = COMPASS.news;
      // The last one ends the walk.
      if (this.relics.found === RELICS.count) this.faintingTime = 0;
    }

    // E picks up the book lying within reach and opens it; once it is the player's, E opens it again anywhere.
    if (controls.pressed('KeyE') && (this.book.taken || this.book.take(x, z))) this.bookView?.show(true);

    // The wristwatch: T raises it and puts it away. While it is up, the wheel sets the time
    // and a click holds the day still for a while. Otherwise a click brings out the compass
    // and puts it away.
    if (controls.pressed('KeyT')) this.held = this.held === 'watch' ? null : 'watch';
    else if (controls.pressed('Mouse0')) {
      if (this.held === 'watch') this.clock.togglePause();
      else this.held = this.held === 'compass' ? null : 'compass';
    }
    if (this.held === 'watch') this.clock.wind(controls.wheel);
    const turn: [number, number] = dt > 0 ? [(camera.yaw - yaw) / dt, (camera.pitch - pitch) / dt] : [0, 0];
    const body = steady ? { stride: 0, speed: 0, turn: [0, 0] as [number, number], time: 0 } : { stride: walker.stride, speed, turn, time: this.time };
    const reading = this.leftArm.update(dt, this.held, body);
    this.armPose = reading.visible ? reading : null;
    // The head drops towards what the hand shows and the eyes narrow on it.
    camera.nod = steady ? 0 : -GLANCE_NOD * reading.glance;
    camera.fov = FOV + (steady ? 0 : pose.fovKick - GLANCE_ZOOM * reading.glance);
  }

  /** Readout of frame rate and GPU time per pass (pass times need `timestamp-query`). */
  private report(now: number): void {
    this.frames++;
    if (now - this.lastReport < 500) return;
    const fps = (this.frames * 1000) / (now - this.lastReport);
    const lines = [`${fps.toFixed(0)} fps`];
    if (this.bench && !this.bench.done) lines.unshift(`benchmark ${Math.round(this.bench.progress * 100)}%`);
    for (const [label, ms] of this.profiler.timings) lines.push(`${label.padEnd(9)} ${ms.toFixed(2)} ms`);
    this.statsPanel.textContent = lines.join('\n');
    this.frames = 0;
    this.lastReport = now;
  }
}
