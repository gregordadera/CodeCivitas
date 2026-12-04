/**
 * The scene of the city: a scene whose objects are not moved.
 *
 * Nothing in the city is placed by a transform. Every mesh lies at the origin and carries its place in its vertices,
 * its instances or its uniforms. three.js does not know that: before every frame it walks the whole scene and works
 * out where each object is. A large city has many thousand meshes, nearly all of them hidden cells of the street, and
 * that walk cost more than a quarter of its frame. So the scene of the city is not walked:
 *
 * - `stillScene()` is a scene that three.js leaves alone before a frame.
 * - `settle(scene)` does the walk once, when the scene was filled.
 * - `placeOnce(object)` is for the rare object that is added later and placed by `position`, `rotation` or `scale`:
 *   it writes the place of the object, which never moves afterwards.
 *
 * The camera is no part of the scene; three.js keeps it current as before.
 */

import { Scene, type Object3D } from "three";

/** A scene whose objects are not walked before every frame. */
export function stillScene(): Scene {
  const scene = new Scene();
  scene.matrixWorldAutoUpdate = false;
  return scene;
}

/** Works out once where everything in the scene is: after the scene was filled. */
export function settle(scene: Scene): void {
  scene.updateMatrixWorld(true);
}

/** Writes the place of an object that was just added to a still scene and is placed by a transform. */
export function placeOnce(object: Object3D): void {
  object.updateMatrix();
  object.matrixAutoUpdate = false;
  object.updateMatrixWorld(true);
}
