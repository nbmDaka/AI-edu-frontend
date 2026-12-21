import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { bindPortraitRig } from './teacher-rig'

describe('portrait rig', () => {
  it('keeps cards aligned, leaves the shoulders still and returns to rest without drift', () => {
    const root = new THREE.Group(), neck = new THREE.Bone(), head = new THREE.Bone()
    const face = new THREE.Bone(), hair = new THREE.Mesh(), brows = new THREE.Mesh()
    root.add(neck, hair, brows)
    neck.name = 'neck_02_2'
    neck.rotation.z = Math.PI / 2
    neck.position.set(0, 1.54, 0)
    neck.add(head)
    head.name = 'head_2'
    head.position.x = .05
    head.add(face)
    face.name = 'FACIAL_C_FacialRoot'
    hair.name = 'Hair_Short'
    brows.name = 'Eyebrows_Natural'
    hair.position.set(0, 1.7, .06)
    brows.position.set(0, 1.67, .1)
    const start = hair.position.clone()
    const position = () => hair.getWorldPosition(new THREE.Vector3())
    const pose = bindPortraitRig(root)!
    expect(position().distanceTo(start)).toBeLessThan(1e-6)
    expect(brows.parent).toBe(head)
    pose(.03, 0, 0)
    expect(position().y).toBeLessThan(start.y)
    expect(root.rotation.x).toBe(0)
    for (let i = 0; i < 100; i++) pose(.03, .02, -.02)
    pose(0, 0, 0)
    expect(position().distanceTo(start)).toBeLessThan(1e-6)
  })
  it('leaves unrecognized assets untouched', () => {
    expect(bindPortraitRig(new THREE.Group())).toBeUndefined()
  })
})
