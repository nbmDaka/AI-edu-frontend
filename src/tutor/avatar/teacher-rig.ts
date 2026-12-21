import * as THREE from 'three'

// The exported face and body have separate skeletons. Resolve the head via
// the facial root, not via the first bone named "head" (often the shirt's).
export function bindPortraitRig(model: THREE.Object3D) {
  const head = model.getObjectByName('FACIAL_C_FacialRoot')?.parent
  const neck = head?.parent
  if (!(head instanceof THREE.Bone) || !(neck instanceof THREE.Bone) ||
      !/^head(_\d+)?$/.test(head.name) || !/^neck_02(_\d+)?$/.test(neck.name)) return

  const cards: THREE.Mesh[] = []
  model.traverse(object => {
    if (object instanceof THREE.Mesh && !(object instanceof THREE.SkinnedMesh) &&
        /^(Hair_|Eyebrows_)/i.test(object.name)) cards.push(object)
  })
  if (!cards.some(c => /^Hair_/i.test(c.name)) || !cards.some(c => /^Eyebrows_/i.test(c.name))) return
  for (const card of cards) head.attach(card)

  // Convert scene axes to each joint's rest frame once. Compose from rest,
  // never from the last frame, so repeated speech and stop cycles cannot drift.
  const joints = [neck, head].map(bone => {
    const space = bone.getWorldQuaternion(new THREE.Quaternion())
    return { bone, rest: bone.quaternion.clone(), space, inverse: space.clone().invert() }
  })
  const turn = new THREE.Quaternion(), angles = new THREE.Euler()
  return (pitch: number, yaw: number, roll: number) => {
    for (const joint of joints) {
      const share = joint.bone === neck ? .32 : .68
      turn.setFromEuler(angles.set(pitch * share, yaw * share, roll * share))
      joint.bone.quaternion.copy(joint.rest).multiply(joint.inverse).multiply(turn).multiply(joint.space)
    }
  }
}
