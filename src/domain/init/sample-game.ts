import { RojoNode } from "../rojo/rojo-project.js";
import { WrittenTree } from "../rojo/project-text.js";

/**
 * The part of `rojo init`'s project tree that is not a script folder, with the
 * colour in the bytes a place file keeps, so syncback finds it unchanged.
 */
const ROJO_TEMPLATE = `{
  "tree": {
    "Workspace": {
      "$properties": {
        "FilteringEnabled": true
      },
      "Baseplate": {
        "$className": "Part",
        "$properties": {
          "Anchored": true,
          "Color": {
            "Color3uint8": [
              99,
              95,
              99
            ]
          },
          "Locked": true,
          "Position": [
            0,
            -10,
            0
          ],
          "Size": [
            512,
            20,
            512
          ]
        }
      }
    },
    "Lighting": {
      "$properties": {
        "Ambient": [
          0,
          0,
          0
        ],
        "Brightness": 2,
        "GlobalShadows": true,
        "Outlines": false,
        "Technology": "Voxel"
      }
    },
    "SoundService": {
      "$properties": {
        "RespectFilteringEnabled": true
      }
    }
  }
}`;

export class SampleGame {
	nodes(): Record<string, Partial<RojoNode>> {
		return (JSON.parse(ROJO_TEMPLATE) as { tree: Record<string, RojoNode> })
			.tree;
	}

	get written(): WrittenTree | undefined {
		return WrittenTree.of(ROJO_TEMPLATE);
	}
}
