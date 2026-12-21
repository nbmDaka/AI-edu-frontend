import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { configureTeacherCards, configureTeacherMaterial, portraitPixelRatio } from './teacher-materials'

describe('portrait materials', () => {
  it('improves low-DPI detail only for small portraits and caps additional pixels', () => {
    const scale = portraitPixelRatio(446, 210, 1)
    expect(scale).toBeGreaterThan(1)
    expect(scale * scale * 446 * 210).toBeCloseTo(180000)
    expect(portraitPixelRatio(1920, 1080, 1)).toBe(1)
    expect(portraitPixelRatio(390, 210, 3)).toBe(2)
    expect(portraitPixelRatio(320, 160, 1)).toBe(1.5)
    expect(portraitPixelRatio(390, 210, 1, true)).toBeGreaterThan(1.7)
    expect(portraitPixelRatio(446, 210, 1, true) ** 2 * 446 * 210).toBeLessThanOrEqual(264001)
    expect(portraitPixelRatio(1920, 1080, 1, true)).toBe(1)
  })
  it('separates skin and eye shader programs and leaves other surfaces intact', () => {
    const left = new THREE.MeshStandardMaterial({ name: 'MI_EyeL_Baked' })
    const right = new THREE.MeshStandardMaterial({ name: 'MI_EyeR_Baked' })
    const skin = new THREE.MeshStandardMaterial({ name: 'MI_Face_Skin_Baked' })
    const mouth = new THREE.MeshStandardMaterial({ name: 'MI_Mouth' })
    const before = mouth.toJSON()
    for (const material of [left, right, skin, mouth]) configureTeacherMaterial(material)
    expect(left.customProgramCacheKey()).toEqual(right.customProgramCacheKey())
    expect(left.customProgramCacheKey()).not.toEqual(skin.customProgramCacheKey())
    expect(skin.customProgramCacheKey()).not.toEqual(mouth.customProgramCacheKey())
    expect(mouth.toJSON()).toEqual(before)
  })
  it('keeps the mentor shading and shader cache isolated from the regular teacher', () => {
    for (const name of ['MI_Face_Skin_Baked', 'MI_EyeR_Baked']) {
      const base = new THREE.MeshStandardMaterial({ name })
      const mentor = base.clone()
      mentor.userData.eduPortrait = 'mentor-v1'
      configureTeacherMaterial(base)
      configureTeacherMaterial(mentor)
      expect(mentor.customProgramCacheKey()).not.toEqual(base.customProgramCacheKey())
      expect(mentor.transparent).toBe(false)
    }
  })
})

describe('teacher hair-card materials', () => {
  it.each(['Eyebrows_M_Natural_CardsMesh_Group0_LOD0_CardMat', 'SKM_Teacher_FaceMesh.001_LashMat', 'MI_Eyelashes'])('uses soft strand coverage for %s', name => {
    const material = new THREE.MeshStandardMaterial({ name })
    configureTeacherCards(material)
    expect(material.transparent).toBe(true)
    expect(material.depthWrite).toBe(false)
    expect(material.alphaTest).toBe(.005)
    expect(material.alphaHash).toBe(false)
    expect(material.side).toBe(THREE.DoubleSide)
  })
  it('keeps head-hair depth masking and leaves unrelated face materials unchanged', () => {
    const hair = new THREE.MeshStandardMaterial({ name: 'Hair_S_Casual_CardMat' })
    configureTeacherCards(hair)
    expect(hair.transparent).toBe(false)
    expect(hair.depthWrite).toBe(true)
    expect(hair.alphaTest).toBe(.12)
    const skin = new THREE.MeshStandardMaterial({ name: 'MI_Face_Skin' })
    const before = skin.toJSON()
    configureTeacherCards(skin)
    expect(skin.toJSON()).toEqual(before)
  })
})
