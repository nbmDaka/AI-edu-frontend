import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { configureTeacherMaterial, portraitPixelRatio, softenMentorHair } from './teacher-materials'
import { bindPortraitRig } from './teacher-rig'
import { smoothChannel, TeacherMotion, type SpeechCue, type TeacherBehavior } from './teacher-motion'

type FaceSample = {
  weights: Record<string, number>
  behavior: TeacherBehavior
  speech?: SpeechCue
}

const canonical = (name: string) => name.toLowerCase().replace(/[^a-z]/g, '')

export class TeacherScene {
  private readonly scene = new THREE.Scene()
  private readonly camera = new THREE.PerspectiveCamera(32, 1, 0.01, 20)
  private readonly renderer: THREE.WebGLRenderer
  private readonly observer: ResizeObserver
  private readonly abort = new AbortController()
  private readonly targets = new Map<string, number>()
  private readonly channels: { name: string; key: string; index: number; values: number[] }[] = []
  private meshCount = 0
  private readonly motion = new TeacherMotion()
  private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
  private readonly pivot = new THREE.Group()
  private poseHead?: ReturnType<typeof bindPortraitRig>
  private pivotHeight = 0
  private trackedGaze = false
  private readonly lookAt = new THREE.Vector3(0, 1.56, 0)
  private readonly front = new THREE.Vector3(0, 0, 1)
  private environment: THREE.WebGLRenderTarget
  private model: THREE.Group | null = null
  private disposed = false
  private frame = 0
  private previous = 0
  private poseAge = 0
  private blinkEnabled = true

  constructor(private readonly host: HTMLElement, private readonly onError: (error: Error) => void,
    private readonly sample?: () => FaceSample | null) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'low-power' })
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1
    this.renderer.domElement.style.cssText = 'display:block;width:100%;height:100%;touch-action:pan-y'
    this.renderer.domElement.setAttribute('aria-label', 'Трёхмерный преподаватель')
    this.renderer.domElement.addEventListener('webglcontextlost', this.contextLost)
    host.append(this.renderer.domElement)
    this.scene.background = new THREE.Color('#e6ebee')
    const room = new RoomEnvironment()
    const generator = new THREE.PMREMGenerator(this.renderer)
    this.environment = generator.fromScene(room, 0.04)
    this.scene.environment = this.environment.texture
    room.dispose()
    generator.dispose()
    this.observer = new ResizeObserver(() => this.resize())
    this.observer.observe(host)
    this.resize()
  }

  private lightPortrait(mentor: boolean): void {
    const lights = new THREE.Group()
    this.scene.environmentIntensity = mentor ? .52 : .58
    lights.add(new THREE.HemisphereLight(0xfffdfb, mentor ? 0xa1b1c4 : 0x8993a1, mentor ? 1 : 1.1))
    const key = new THREE.DirectionalLight(mentor ? 0xfff8f1 : 0xfff6ed, mentor ? 2.7 : 2.45)
    key.position.set(mentor ? -2.55 : -1.6, mentor ? 1.35 : 1.6, 2.3)
    const fill = new THREE.DirectionalLight(0xe2eeff, mentor ? .81 : .95)
    fill.position.set(1.4, .55, 1.8)
    const rim = new THREE.DirectionalLight(0xf4f8ff, mentor ? 1.65 : .78)
    rim.position.set(mentor ? 1.95 : 1.4, 1.9, -2)
    lights.add(key, fill, rim)
    lights.rotation.y = Math.atan2(this.front.x, this.front.z)
    this.scene.add(lights)
  }

  async load(modelUrl: string): Promise<void> {
    const url = new URL(modelUrl, window.location.href)
    if (url.origin !== window.location.origin) throw new Error('Модель должна загружаться с сервера платформы.')
    const response = await fetch(url, { credentials: 'same-origin', signal: this.abort.signal })
    if (!response.ok) throw new Error('Не удалось загрузить модель преподавателя.')
    if (Number(response.headers.get('Content-Length')) > 15 * 1024 * 1024) throw new Error('Файл модели превышает допустимый размер.')
    const bytes = await response.arrayBuffer()
    if (bytes.byteLength > 15 * 1024 * 1024) throw new Error('Файл модели превышает допустимый размер.')
    if (this.disposed) return
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
    const gltf = await loader.parseAsync(bytes, new URL('.', url).href)
    if (this.disposed) { this.disposeModel(gltf.scene); return }
    this.model = gltf.scene
    const faceBounds = new THREE.Box3()
    gltf.scene.updateMatrixWorld(true)
    let nose: THREE.Object3D | undefined
    gltf.scene.traverse(object => {
      if (!nose && /facial_c_nose(?:tip|bridge|root)?(?:_\d+)?$/i.test(object.name)) nose = object
      if (!(object instanceof THREE.Mesh)) return
      if (/facemesh/i.test(object.name)) faceBounds.union(new THREE.Box3().setFromObject(object, true))
      if (object.morphTargetDictionary && object.morphTargetInfluences) {
        this.meshCount++
        for (const [name, index] of Object.entries(object.morphTargetDictionary)) {
          this.channels.push({ name, key: canonical(name), index, values: object.morphTargetInfluences })
        }
      }
      const materials = Array.isArray(object.material) ? object.material : [object.material]
      for (const material of materials) {
        if (material instanceof THREE.MeshStandardMaterial) configureTeacherMaterial(material)
      }
    })
    if (!this.channels.some(channel => channel.key === 'jawopen')) {
      throw new Error('В модели отсутствует лицевая анимация.')
    }
    if (faceBounds.isEmpty()) throw new Error('Не удалось определить положение головы.')
    faceBounds.getCenter(this.lookAt)
    this.lookAt.y = faceBounds.max.y - 0.15
    if (nose) {
      const direction = nose.getWorldPosition(new THREE.Vector3()).sub(this.lookAt)
      direction.y = 0
      if (direction.length() > 0.015) this.front.copy(direction.normalize())
    }
    const mentor = gltf.parser.json.asset.extras?.variant === 'AI Edu Mentor 01'
    this.lightPortrait(mentor)
    if (mentor) {
      this.poseHead = bindPortraitRig(gltf.scene)
      softenMentorHair(gltf.scene)
    }
    this.pivot.position.copy(this.lookAt)
    this.pivot.position.y -= .105
    this.pivotHeight = this.pivot.position.y
    gltf.scene.position.sub(this.pivot.position)
    this.pivot.add(gltf.scene)
    this.scene.add(this.pivot)
    this.pivot.updateMatrixWorld(true)
    this.resize()
    await this.renderer.compileAsync(this.scene, this.camera)
    if (this.disposed) return
    this.frame = requestAnimationFrame(this.render)
  }

  setFace(weights: Record<string, number>): void {
    this.targets.clear()
    this.trackedGaze = false
    for (const [name, weight] of Object.entries(weights)) {
      if (!Number.isFinite(weight)) continue
      const key = canonical(name)
      if (key.startsWith('eyelook') && weight > .001) this.trackedGaze = true
      this.targets.set(key, THREE.MathUtils.clamp(weight, 0, 1))
    }
  }

  setBlink(enabled: boolean): void { this.blinkEnabled = enabled }
  reset(): void { this.setFace({}); this.poseAge = 0 }

  inspect() {
    return {
      loaded: !!this.model,
      morphNames: [...new Set(this.channels.map(channel => channel.name))],
      meshes: this.meshCount,
      lookAt: this.lookAt.toArray(),
      front: this.front.toArray(),
      drawCalls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
      programs: this.renderer.info.programs?.length,
      weights: Object.fromEntries(this.targets),
    }
  }

  private readonly render = (time: number) => {
    if (this.disposed) return
    // Poll audio every frame. Only throttle drawing a waiting portrait, never
    // the playback scheduler or the first frame of an incoming response.
    const sample = this.sample?.()
    const waiting = sample && sample.behavior !== 'speaking' && !this.targets.size
    if (waiting && this.previous && time - this.previous < 1000 / 30 - .5) {
      this.frame = requestAnimationFrame(this.render)
      return
    }
    const delta = this.previous ? Math.min((time - this.previous) / 1000, 0.1) : 1 / 60
    this.previous = time
    if (sample) this.setFace(sample.weights)
    this.poseAge = this.targets.size ? this.poseAge + delta : 0
    const manual = !sample && this.targets.size > 0
    const sourceBlink = Math.max(this.targets.get('eyeblinkleft') ?? 0, this.targets.get('eyeblinkright') ?? 0)
    this.motion.update(delta, sample?.behavior ?? 'idle', manual || this.reducedMotion.matches,
      this.blinkEnabled, sample?.speech, sourceBlink, this.targets.get('jawopen'))
    const { pitch, yaw, roll } = this.motion
    if (this.poseHead) this.poseHead(pitch, yaw, roll)
    else this.pivot.rotation.set(pitch, yaw, roll)
    this.pivot.position.y = this.pivotHeight + this.motion.breath
    for (const { key, index, values } of this.channels) {
      const target = this.motion.target(key, this.targets.get(key) ?? 0, this.trackedGaze)
      values[index] = smoothChannel(key, values[index], target, delta, this.poseAge)
    }
    this.renderer.render(this.scene, this.camera)
    this.frame = requestAnimationFrame(this.render)
  }

  private resize(): void {
    if (this.disposed) return
    const width = Math.max(this.host.clientWidth, 1)
    const height = Math.max(this.host.clientHeight, 1)
    this.previous = 0
    this.renderer.setDrawingBufferSize(width, height, portraitPixelRatio(width, height, window.devicePixelRatio || 1, !!this.poseHead))
    this.camera.aspect = width / height
    const span = Math.max(0.40, 0.48 / this.camera.aspect)
    const distance = span / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)))
    this.camera.position.copy(this.lookAt).addScaledVector(this.front, distance)
    this.camera.position.y += 0.055
    this.camera.lookAt(this.lookAt)
    this.camera.updateProjectionMatrix()
  }

  private readonly contextLost = (event: Event) => {
    event.preventDefault()
    cancelAnimationFrame(this.frame)
    this.onError(new Error('Графический контекст потерян. Перезагрузите тьютора.'))
  }

  private disposeModel(model: THREE.Object3D): void {
    const geometries = new Set<THREE.BufferGeometry>()
    const materials = new Set<THREE.Material>()
    const textures = new Set<THREE.Texture>()
    const skeletons = new Set<THREE.Skeleton>()
    model.traverse(object => {
      if (!(object instanceof THREE.Mesh)) return
      geometries.add(object.geometry)
      if (object instanceof THREE.SkinnedMesh) skeletons.add(object.skeleton)
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) materials.add(material)
    })
    for (const geometry of geometries) geometry.dispose()
    for (const material of materials) {
      for (const value of Object.values(material)) if (value instanceof THREE.Texture) textures.add(value)
      material.dispose()
    }
    for (const texture of textures) texture.dispose()
    for (const skeleton of skeletons) skeleton.dispose()
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.abort.abort()
    cancelAnimationFrame(this.frame)
    this.observer.disconnect()
    this.renderer.domElement.removeEventListener('webglcontextlost', this.contextLost)
    if (this.model) this.disposeModel(this.model)
    this.environment.dispose()
    this.renderer.dispose()
    this.renderer.forceContextLoss()
    this.renderer.domElement.remove()
  }
}
