import * as THREE from 'three'

// Smooth small low-DPI portraits without changing the hair mask. Never add
// pixels on large canvases, or raise the native 2x cap on high-DPI screens.
export function portraitPixelRatio(width: number, height: number, deviceRatio: number, mentor = false): number {
  const detail = Math.min(mentor ? 1.85 : 1.5, Math.sqrt((mentor ? 264000 : 180000) / (width * height)))
  return Math.min(2, Math.max(deviceRatio, detail))
}

export function configureTeacherMaterial(material: THREE.MeshStandardMaterial): void {
  const mentor = material.userData.eduPortrait === 'mentor-v1'
  if (/DefaultGarment.*Shirt/.test(material.name)) material.color.set('#465983')
  else if (/^MI_Teeth_Baked/.test(material.name)) material.color.set('#e8e6e3')
  else if (/^MI_Eye[LR]_Baked/.test(material.name)) {
    material.envMapIntensity = mentor ? .48 : .36
    material.roughness = .17
    // The exported base color lacks the MetaHuman pupil. Keep the iris texture
    // and let the scene lights provide moving highlights, not painted white dots.
    material.onBeforeCompile = shader => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `
        #include <map_fragment>
        #ifdef USE_MAP
          float radius = length(vMapUv - vec2(0.5));
          float edge = max(0.004, 0.5 * fwidth(radius));
          float iris = 1.0 - smoothstep(0.14 - edge, 0.165 + edge, radius);
          float rim = smoothstep(0.10, 0.15, radius) * iris;
          diffuseColor.rgb *= 1.0 - 0.10 * iris - 0.32 * rim;
          ${mentor ? 'diffuseColor.rgb *= mix(vec3(1.0), vec3(.62, .74, .87), iris);' : ''}
          float pupil = smoothstep(0.061 - edge, 0.061 + edge, radius);
          diffuseColor.rgb = mix(vec3(0.003), diffuseColor.rgb, pupil);
        #endif
      `)
    }
    material.customProgramCacheKey = () => mentor ? 'eduai-mentor-iris-v1' : 'eduai-teacher-iris-v2'
    material.needsUpdate = true
  } else if (/^MI_(?:Face_Skin|Skin_Face|Head_Skin|Skin_Head|Body_Skin|Skin_Body)/i.test(material.name)) {
    // A slight warm wrap on grazing angles, without an extra render pass.
    material.onBeforeCompile = shader => {
      if (mentor) {
        // Alpha below .6 stores stubble, above .6 softens under-eye shadows. Work in
        // rest space so the short strands follow the cheeks and chin during speech.
        shader.vertexShader = 'varying vec3 mentorRest;\n' + shader.vertexShader.replace(
          '#include <begin_vertex>', '#include <begin_vertex>\n mentorRest = position * 911.57;')
        shader.fragmentShader = 'varying vec3 mentorRest;\n' + shader.fragmentShader.replace('#include <color_fragment>', `
          #include <color_fragment>
          #ifdef USE_COLOR_ALPHA
            float density = max(.6 - vColor.a, 0.);
            diffuseColor.rgb *= 1. + vec3(.88, 1., 1.) * max(vColor.a - .6, 0.);
            vec2 skin = vec2(mentorRest.x - .52 * sign(mentorRest.x) * (mentorRest.z - 104.0) *
              smoothstep(14., 57., abs(mentorRest.x)), mentorRest.y);
            vec2 uv = mat2(.96, .28, -.28, .96) * skin * vec2(.96, .81);
            vec2 cell = floor(uv);
            vec3 seed = fract(cell.xyx * vec3(.1031, .1030, .0973));
            seed += dot(seed, seed.yzx + 33.33);
            vec3 jitter = fract((seed.xxy + seed.yzz) * seed.zyx);
            vec2 strand = fract(uv) - .5 - (jitter.xy - .5) * vec2(.64, .42);
            strand.x += strand.y * (.85 * (jitter.z - .5) + .28 * sign(mentorRest.x) - .22);
            float width = clamp(length(fwidth(uv)) * .32, .04, .38);
            float dist = length(strand * vec2(1., .36));
            float hair = 1. - smoothstep(.054 - width, .066 + width, dist);
            float detail = 1. - smoothstep(.39, 1.25, length(fwidth(uv)));
            diffuseColor.rgb *= 1. - density * (.15 + detail * (hair * (1. + .88 * jitter.z) - .10));
            // Soft contact shadow at the hairline, fixed to the forehead in rest space.
            float hairline = mentorRest.y + .005 * mentorRest.x * mentorRest.x;
            float roots = smoothstep(853., 886., hairline) * smoothstep(20., 54., mentorRest.z);
            diffuseColor.rgb *= 1. - .21 * roots;
            diffuseColor.a = 1.;
          #endif
        `)
      }
      shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_end>', `
        #include <lights_fragment_end>
        float wrap = 1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
        reflectedLight.indirectDiffuse *= vec3(1.0) + vec3(0.16, 0.075, 0.04) * wrap;
      `)
    }
    material.customProgramCacheKey = () => mentor ? 'eduai-mentor-skin-v2' : 'eduai-teacher-skin-wrap-v1'
    material.needsUpdate = true
  } else configureTeacherCards(material)
}

export function configureTeacherCards(material: THREE.MeshStandardMaterial): void {
  const fine = /eyebrows|eyelashes|lashmat/i.test(material.name)
  if (!fine && !/hair/i.test(material.name)) return
  material.side = THREE.DoubleSide
  material.alphaHash = false
  material.alphaToCoverage = false
  material.alphaTest = fine ? .005 : material.userData.eduPortrait === 'mentor-v1' ? .16 : .12
  material.transparent = fine
  material.depthWrite = !fine
  material.forceSinglePass = true
  if (/eyebrows/i.test(material.name)) {
    // Keep thin strands legible in the small tutor panel without a hard alpha edge.
    material.onBeforeCompile = shader => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `
        #include <map_fragment>
        diffuseColor.rgb *= 0.78;
        diffuseColor.a += 0.55 * diffuseColor.a * (1.0 - diffuseColor.a);
      `)
    }
    material.customProgramCacheKey = () => 'eduai-teacher-brow-coverage-v1'
  }
  material.needsUpdate = true
}

// Opaque strands write depth first. Only their fine edges blend over the skin
// and background, so unsorted cards can't show through the whole haircut.
export function softenMentorHair(model: THREE.Object3D): void {
  const hair = model.getObjectByName('Hair_S_Casual_CardsMesh_Group0_LOD0')
  if (!(hair instanceof THREE.Mesh) || hair instanceof THREE.SkinnedMesh) return
  const core = hair.material
  if (!(core instanceof THREE.MeshStandardMaterial) || !core.map || core.userData.eduPortrait !== 'mentor-v1') return
  core.alphaTest = .55
  core.roughness = .71
  core.envMapIntensity = .67
  const edge = core.clone()
  edge.name = 'MentorStrandEdges'
  edge.transparent = true
  edge.depthWrite = false
  edge.alphaTest = .012
  edge.forceSinglePass = true
  edge.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `
      #include <map_fragment>
      if (diffuseColor.a >= ${core.alphaTest}) discard;
      diffuseColor.a = smoothstep(.012, ${core.alphaTest}, diffuseColor.a);
    `)
  }
  edge.customProgramCacheKey = () => 'eduai-mentor-hair-soft-v2'
  hair.add(new THREE.Mesh(hair.geometry, edge))
}
