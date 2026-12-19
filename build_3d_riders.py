"""Build 3 consistent, rigged, animated 3D surfers (brock.glb, marcus.glb, maya.glb)
and matching coastal-lit EEVEE portrait thumbnails using Blender 5.3 + MPFB2 CC0 assets.

Run:
  /Applications/Blender.app/Contents/MacOS/Blender --background --python /Users/sbmalik/Desktop/engineering/misc_tasks/ride-on-waters/build_3d_riders.py
"""
import importlib
import json
import math
import os
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector
from mathutils.kdtree import KDTree

MPFB = "bl_ext.blender_org.mpfb"
OUT_DIR = "/Users/sbmalik/Desktop/engineering/misc_tasks/ride-on-waters/game/assets/riders"
SCRATCH_DIR = "/Users/sbmalik/.gemini/antigravity/brain/96c49206-5d2b-4d4c-bb99-7c1f4298832d/scratch"
TEX_TMP_DIR = os.path.join(SCRATCH_DIR, "rider_textures")

# Note: Blender world uses +Z up, -Y forward (character faces -Y in MPFB!).
# When exported via glTF (Y-up), Blender (x, y, z) -> glTF (x, z, -y), so facing -Y becomes facing +Z (toward camera!).

RIDERS = [
    {
        "id": "brock",
        "name": "Brock",
        "target_height": 1.84,
        "macro": {
            "gender": 1.0,
            "age": 0.50,
            "muscle": 0.86,
            "weight": 0.50,
            "height": 0.78,
            "proportions": 0.85,
            "race": {"asian": 0.0, "caucasian": 1.0, "african": 0.0},
        },
        "skin": "young_caucasian_male",
        "skin_warmth": (1.03, 0.90, 0.78),
        "skin_bright": 0.88,
        "hair": "short02",
        "hair_tint": (0.62, 0.46, 0.28),
        "brow_tint": (0.20, 0.13, 0.08),
        "eye_tint": (0.26, 0.42, 0.48),
        "outfit": "brock_vest_shorts",
        "top_base": (0.30, 0.33, 0.37),
        "top_accent": (0.91, 0.41, 0.12),
        "shorts_base": (0.27, 0.30, 0.35),
        "shorts_accent": (0.91, 0.41, 0.12),
        "board_tail_x": -0.49,
        "board_tail_y": -0.06,
        "board_height": 1.98,
        "board_scale": 0.80,
        "board_rail_x": -0.258,
        "board_grip_z": 1.00,
        "seed": 1.1,
    },
    {
        "id": "marcus",
        "name": "Marcus",
        "target_height": 1.88,
        "macro": {
            "gender": 1.0,
            "age": 0.46,
            "muscle": 0.78,
            "weight": 0.48,
            "height": 0.84,
            "proportions": 0.88,
            "race": {"asian": 0.0, "caucasian": 0.0, "african": 1.0},
        },
        "skin": "young_african_male",
        "skin_warmth": (1.06, 0.97, 0.88),
        "skin_bright": 0.98,
        "hair": "short01",
        "hair_tint": (0.15, 0.135, 0.125),
        "brow_tint": (0.04, 0.035, 0.03),
        "eye_tint": (0.18, 0.11, 0.07),
        "outfit": "marcus_rashguard_shorts",
        "top_base": (0.14, 0.34, 0.72),
        "top_accent": (0.95, 0.70, 0.17),
        "shorts_base": (0.17, 0.22, 0.35),
        "shorts_accent": (0.95, 0.70, 0.17),
        "board_tail_x": -0.50,
        "board_tail_y": -0.06,
        "board_height": 2.02,
        "board_scale": 0.81,
        "board_rail_x": -0.264,
        "board_grip_z": 1.02,
        "seed": 2.7,
    },
    {
        "id": "maya",
        "name": "Maya",
        "target_height": 1.72,
        "macro": {
            "gender": 0.0,
            "age": 0.44,
            "muscle": 0.56,
            "weight": 0.44,
            "height": 0.62,
            "proportions": 0.80,
            "race": {"asian": 0.15, "caucasian": 0.85, "african": 0.0},
        },
        "skin": "young_caucasian_female",
        "skin_warmth": (1.03, 0.91, 0.80),
        "skin_bright": 0.91,
        "hair": "long01",
        "hair_tint": (0.52, 0.34, 0.20),
        "brow_tint": (0.16, 0.10, 0.06),
        "eye_tint": (0.28, 0.40, 0.36),
        "outfit": "maya_full_wetsuit",
        "top_base": (0.17, 0.26, 0.40),
        "top_accent": (0.18, 0.80, 0.73),
        "shorts_base": (0.94, 0.37, 0.45),
        "shorts_accent": (0.18, 0.80, 0.73),
        "board_tail_x": -0.46,
        "board_tail_y": -0.06,
        "board_height": 1.88,
        "board_scale": 0.76,
        "board_rail_x": -0.240,
        "board_grip_z": 0.94,
        "seed": 4.3,
    },
]

FPS = 20
ANIM_DURATION = 8.0
NUM_FRAMES = int(FPS * ANIM_DURATION)  # 160 frames, seamless loop


def _svc(name):
    return importlib.import_module(f"{MPFB}.services.{name}")


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.preferences.addon_enable(module=MPFB)


def asset_path(kind, name):
    AssetService = _svc("assetservice").AssetService
    f = AssetService.find_asset_absolute_path(name + ".mhclo", kind)
    if f is None:
        cands = [str(p) for p in AssetService.list_mhclo_assets(kind) if os.path.basename(str(p)) == name + ".mhclo"]
        f = cands[0] if cands else None
    return f


def skin_path(name):
    AssetService = _svc("assetservice").AssetService
    cands = [str(p) for p in AssetService.list_mhmat_assets("skins") if os.path.basename(str(p)) == name + ".mhmat"]
    return cands[0]


def make_image_copy(src_img, out_path, size=1024, tint=(1.0, 1.0, 1.0), bright=1.0, is_hair=False):
    """Resize/tint an image using Blender's built-in pixel buffer + numpy and save cleanly."""
    img = src_img.copy()
    if img.size[0] != size or img.size[1] != size:
        img.scale(size, size)
    px = np.array(img.pixels[:], dtype=np.float32).reshape((size, size, 4))
    rgb = px[:, :, :3]
    alpha = px[:, :, 3:4]

    if is_hair:
        # Boost strand vibrancy while keeping high natural hair texture contrast
        lum = (rgb[:, :, 0:1] * 0.299 + rgb[:, :, 1:2] * 0.587 + rgb[:, :, 2:3] * 0.114)
        shade = np.clip(0.22 + lum * 1.70, 0.12, 1.48)
        rgb = np.clip(shade * np.array(tint, dtype=np.float32).reshape(1, 1, 3), 0.0, 1.0)
        alpha = np.clip(alpha, 0.0, 1.0)
    else:
        rgb = np.clip(rgb * np.array(tint, dtype=np.float32).reshape(1, 1, 3) * bright, 0.0, 1.0)

    out_px = np.concatenate([rgb, alpha], axis=2).ravel()
    img.pixels.foreach_set(out_px)
    img.filepath_raw = out_path
    img.file_format = "PNG"
    img.save()
    bpy.data.images.remove(img)
    loaded = bpy.data.images.load(out_path, check_existing=False)
    loaded.pack()
    return loaded


def make_solid_mat(name, base_rgb, roughness=0.55, metallic=0.0, img=None, alpha_blend=False):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = (*base_rgb, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if img is not None:
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = img
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
        if alpha_blend:
            nt.links.new(tex.outputs["Alpha"], bsdf.inputs["Alpha"])
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    if alpha_blend:
        if hasattr(mat, "blend_method"):
            mat.blend_method = "CLIP"
        if hasattr(mat, "surface_render_method"):
            mat.surface_render_method = "DITHERED"
    return mat


def find_first_image(obj):
    if obj.data.materials:
        for mat in obj.data.materials:
            if mat and mat.use_nodes:
                for node in mat.node_tree.nodes:
                    if node.type == "TEX_IMAGE" and node.image is not None:
                        return node.image
    return None


def bake_expression_into_basis(body_obj):
    """Add a subtle relaxed confident smile/brow into the Basis mesh and add a clean Blink shape key."""
    TargetService = _svc("targetservice").TargetService
    mpfb_dir = os.path.dirname(importlib.import_module(MPFB).__file__)
    units_dir = os.path.join(mpfb_dir, "data", "targets", "expression", "units", "caucasian")

    def load_unit(fname, weight):
        p = os.path.join(units_dir, fname)
        if not os.path.exists(p):
            return None
        sk_name = f"tmp_{fname}"
        TargetService.load_target(body_obj, p, weight=weight, name=sk_name)
        sk = body_obj.data.shape_keys.key_blocks.get(sk_name)
        return sk

    # Ensure Basis exists
    if not body_obj.data.shape_keys:
        body_obj.shape_key_add(name="Basis", from_mix=False)

    basis = body_obj.data.shape_keys.key_blocks["Basis"]
    n_verts = len(body_obj.data.vertices)
    basis_co = np.empty(n_verts * 3, dtype=np.float32)
    basis.data.foreach_get("co", basis_co)

    # Keep natural neutral MPFB face (zero grumpy mouth-corner puller artifact!)
    cur_basis = basis_co.copy()
    # 2. Build clean single 'Blink' shape key combining both eyes closed
    blink_delta = np.zeros(n_verts * 3, dtype=np.float32)
    for fname in ("eye-left-closure.target.gz", "eye-right-closure.target.gz"):
        sk = load_unit(fname, 1.0)
        if sk is not None:
            buf = np.empty(n_verts * 3, dtype=np.float32)
            sk.data.foreach_get("co", buf)
            blink_delta += (buf - cur_basis)
            body_obj.shape_key_remove(sk)

    blink_sk = body_obj.shape_key_add(name="Blink", from_mix=False)
    blink_sk.data.foreach_set("co", cur_basis + blink_delta)
    blink_sk.value = 0.0
    body_obj.data.update()
    return blink_delta.reshape((n_verts, 3))


def transfer_blink_to_eyelashes(body_obj, lash_obj, blink_delta):
    """Transfer nearest body eyelid Blink delta onto eyelashes mesh so lashes close cleanly with lids."""
    if lash_obj is None:
        return
    n_body = len(body_obj.data.vertices)
    kd = KDTree(n_body)
    for i, v in enumerate(body_obj.data.vertices):
        kd.insert(v.co, i)
    kd.balance()

    if not lash_obj.data.shape_keys:
        lash_obj.shape_key_add(name="Basis", from_mix=False)
    blink_sk = lash_obj.shape_key_add(name="Blink", from_mix=False)
    for i, v in enumerate(lash_obj.data.vertices):
        _, idx, _ = kd.find(v.co)
        blink_sk.data[i].co = v.co + Vector(blink_delta[idx])
    blink_sk.value = 0.0
    lash_obj.data.update()


def dominant_bone_groups(body_obj):
    """Return list mapping each vertex index -> dict of {group_name: weight}."""
    g_names = [vg.name for vg in body_obj.vertex_groups]
    out = []
    for v in body_obj.data.vertices:
        d = {}
        for g in v.groups:
            if g.weight > 0.02:
                d[g_names[g.group]] = g.weight
        out.append(d)
    return out


def weight_sum(vd, names):
    return sum(vd.get(n, 0.0) for n in names)


def extract_garment_mesh(body_obj, arm_obj, name, vert_mask, offset_dist=0.0055, flare_fn=None, color_fn=None, roughness=0.72, tex_size=1024):
    """Extract a tight-fitting 3D garment directly from body_obj topology with clean thickness,
    exact skeletal weights, and a crisp custom UV-mapped fabric texture (neoprene/boardshorts)."""
    n_verts = len(body_obj.data.vertices)
    v_weights = [{} for _ in range(n_verts)]
    g_names = [vg.name for vg in body_obj.vertex_groups]
    for i, v in enumerate(body_obj.data.vertices):
        for g in v.groups:
            if g.weight > 0.001:
                v_weights[i][g_names[g.group]] = g.weight

    # Build new mesh keeping only faces where ALL vertices are in vert_mask
    old_to_new = {}
    new_verts = []
    new_faces = []
    new_weights = []

    for poly in body_obj.data.polygons:
        if all(vert_mask[vi] for vi in poly.vertices):
            f_idx = []
            for vi in poly.vertices:
                if vi not in old_to_new:
                    old_to_new[vi] = len(new_verts)
                    v = body_obj.data.vertices[vi]
                    p = v.co.copy()
                    n = v.normal.copy()
                    if flare_fn is not None:
                        p = flare_fn(p, n)
                    else:
                        p = p + n * offset_dist
                    new_verts.append(p)
                    new_weights.append(v_weights[vi])
                f_idx.append(old_to_new[vi])
            new_faces.append(f_idx)

    if not new_faces:
        return None

    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(p) for p in new_verts], [], new_faces)
    me.update()

    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    ob.parent = arm_obj
    mod_arm = ob.modifiers.new("Armature", "ARMATURE")
    mod_arm.object = arm_obj

    # Smooth boundary edges cleanly so collars, sleeve hems & shorts hems form organic curves (zero sawtooth!)
    bm = bmesh.new()
    bm.from_mesh(me)
    boundary_verts = [v for v in bm.verts if v.is_boundary]
    if boundary_verts:
        for _ in range(2):
            bmesh.ops.smooth_vert(bm, verts=boundary_verts, factor=0.45, use_axis_x=True, use_axis_y=True, use_axis_z=True)
    if "shorts" in name:
        interior_verts = [v for v in bm.verts if not v.is_boundary]
        if interior_verts:
            for _ in range(3):
                bmesh.ops.smooth_vert(bm, verts=interior_verts, factor=0.42, use_axis_x=True, use_axis_y=True, use_axis_z=False)

    # Create clean front-facing planar/cylindrical UVs for crisp athletic striping
    xs = [v.co.x for v in bm.verts]
    zs = [v.co.z for v in bm.verts]
    z_min, z_max = min(zs), max(zs)
    z_span = max(1e-4, z_max - z_min)
    x_abs = max(0.05, max(abs(x) for x in xs))

    uv_layer = bm.loops.layers.uv.new("UVMap")
    for f in bm.faces:
        for loop in f.loops:
            co = loop.vert.co
            u = 0.5 + (co.x / (x_abs * 2.08))
            v = (co.z - z_min) / z_span
            loop[uv_layer].uv = (max(0.005, min(0.995, u)), max(0.005, min(0.995, v)))

    bm.to_mesh(me)
    bm.free()

    # Copy exact bone weights from underlying body vertices
    for gn in g_names:
        ob.vertex_groups.new(name=gn)
    for ni, wmap in enumerate(new_weights):
        for gn, wv in wmap.items():
            ob.vertex_groups[gn].add([ni], wv, "REPLACE")

    # Recalculate outward normals cleanly and skip Solidify on snug neoprene/wetsuits (prevents vertical spikes!)
    for p in ob.data.polygons:
        p.use_smooth = True
    ob.data.update()

    # Generate crisp UV fabric texture via numpy + color_fn
    if color_fn is not None:
        tex_path = os.path.join(TEX_TMP_DIR, f"{name}.png")
        u_grid, v_grid = np.meshgrid(
            np.linspace(0.0, 1.0, tex_size, dtype=np.float32),
            np.linspace(0.0, 1.0, tex_size, dtype=np.float32),
        )
        rgb = color_fn(u_grid, v_grid, tex_size)
        alpha = np.ones((tex_size, tex_size, 1), dtype=np.float32)
        rgba = np.concatenate([np.clip(rgb, 0.0, 1.0), alpha], axis=2)

        img = bpy.data.images.new(f"{name}_tex", width=tex_size, height=tex_size, alpha=False)
        img.pixels.foreach_set(rgba.ravel())
        img.filepath_raw = tex_path
        img.file_format = "PNG"
        img.save()
        bpy.data.images.remove(img)
        packed_img = bpy.data.images.load(tex_path, check_existing=False)
        packed_img.pack()
        mat = make_solid_mat(f"Cloth_{name}", (1.0, 1.0, 1.0), roughness=roughness, img=packed_img)
    else:
        mat = make_solid_mat(f"Cloth_{name}", (0.15, 0.17, 0.20), roughness=roughness)

    ob.data.materials.append(mat)
    return ob


def delete_covered_body_faces(body_obj, covered_mask):
    """Remove body faces strictly interior to opaque surfwear so there is ZERO skin pokethrough."""
    bm = bmesh.new()
    bm.from_mesh(body_obj.data)
    bm.verts.ensure_lookup_table()
    bm.faces.ensure_lookup_table()
    to_del = [f for f in bm.faces if all(covered_mask[v.index] for v in f.verts)]
    bmesh.ops.delete(bm, geom=to_del, context="FACES")
    bm.to_mesh(body_obj.data)
    bm.free()
    body_obj.data.update()


def make_fabric_grain(u, v, size, strength=0.045):
    # Subtle micro-neoprene / ripstop weave texture
    w1 = np.sin(u * size * 1.15) * np.sin(v * size * 1.15)
    w2 = np.sin((u + v) * size * 0.55)
    return 1.0 + (w1 * 0.65 + w2 * 0.35) * strength


def smoothstep_np(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def blend_rgb(rgb, color, mask):
    m = np.clip(mask, 0.0, 1.0)[:, :, None]
    c = np.asarray(color, dtype=np.float32).reshape(1, 1, 3)
    return rgb * (1.0 - m) + c * m


def strip_helper_geometry(body_obj):
    """Permanently delete MPFB HelperGeometry/JointCubes vertices not in 'body' vertex group
    while preserving Basis + Blink shape keys and all game_engine skeletal weights."""
    mask_mod = body_obj.modifiers.get("Hide helpers")
    if mask_mod is not None:
        body_obj.modifiers.remove(mask_mod)

    body_vg = body_obj.vertex_groups.get("body")
    if body_vg is None:
        return
    body_gidx = body_vg.index

    bpy.ops.object.select_all(action="DESELECT")
    body_obj.select_set(True)
    bpy.context.view_layer.objects.active = body_obj
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="DESELECT")
    bpy.ops.object.mode_set(mode="OBJECT")

    # Select every vertex NOT belonging to the 'body' vertex group
    for v in body_obj.data.vertices:
        in_body = any(g.group == body_gidx and g.weight > 0.5 for g in v.groups)
        v.select = not in_body

    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.delete(type="VERT")
    bpy.ops.object.mode_set(mode="OBJECT")
    body_obj.data.update()


def build_outfit(rider, body_obj, arm_obj, z_min=0.0, native_height=1.7):
    """Create crisp, modest, full-coverage 3D surfwear matched to each rider's palette."""
    vds = dominant_bone_groups(body_obj)
    n_verts = len(body_obj.data.vertices)
    coords = [v.co for v in body_obj.data.vertices]
    outfit = rider["outfit"]
    garments = []
    covered_skin = [False] * n_verts

    arm_bones = ("upperarm_l", "upperarm_r", "lowerarm_l", "lowerarm_r")
    hand_bones = (
        "hand_l", "hand_r",
        "thumb_01_l", "thumb_02_l", "thumb_03_l", "thumb_01_r", "thumb_02_r", "thumb_03_r",
        "index_01_l", "index_02_l", "index_03_l", "index_01_r", "index_02_r", "index_03_r",
        "middle_01_l", "middle_02_l", "middle_03_l", "middle_01_r", "middle_02_r", "middle_03_r",
        "ring_01_l", "ring_02_l", "ring_03_l", "ring_01_r", "ring_02_r", "ring_03_r",
        "pinky_01_l", "pinky_02_l", "pinky_03_l", "pinky_01_r", "pinky_02_r", "pinky_03_r",
    )
    head_bones = ("neck_01", "head")

    top_base = np.array(rider["top_base"], dtype=np.float32)
    top_acc = np.array(rider["top_accent"], dtype=np.float32)
    sh_base = np.array(rider["shorts_base"], dtype=np.float32)
    sh_acc = np.array(rider["shorts_accent"], dtype=np.float32)

    # Use normalized character height ratios relative to cleaned body [z_min, z_min + native_height]
    def zfrac(co):
        return (co.z - z_min) / max(0.1, native_height)

    neck_base_z = arm_obj.data.bones["neck_01"].head_local.z if "neck_01" in arm_obj.data.bones else (z_min + 0.855 * native_height)

    def in_crew_collar(co, vd, mock_extra=0.0):
        # Scooped crew-neck front (slightly lower at center sternum -Y, higher across traps/shoulders & back)
        front_scoop = max(0.0, -co.y / 0.11) * max(0.0, 1.0 - abs(co.x) / 0.095)
        z_top = neck_base_z + (0.016 + mock_extra) * native_height - 0.022 * native_height * front_scoop
        return co.z <= z_top and weight_sum(vd, ("head",)) < 0.06

    def loose_shorts_flare(p, n):
        zf_v = (p.z - z_min) / max(0.1, native_height)
        t_hem = max(0.0, min(1.0, (0.545 - zf_v) / 0.200))
        flare = 0.016 + 0.028 * t_hem
        out = p + n * flare
        if abs(p.x) < 0.095 * (native_height / 1.8) and t_hem > 0.15:
            out.y -= 0.008 * t_hem
        return out

    if outfit == "brock_vest_shorts":
        vest_mask = [False] * n_verts
        shorts_mask = [False] * n_verts
        for i, co in enumerate(coords):
            zf = zfrac(co)
            vd = vds[i]
            w_larm = weight_sum(vd, ("lowerarm_l", "lowerarm_r"))
            w_hand = weight_sum(vd, hand_bones)
            # Clean athletic short-sleeve rashguard tee wrapping over full shoulders to neck base
            if 0.485 <= zf and in_crew_collar(co, vd, mock_extra=0.0) and w_larm < 0.15 and w_hand < 0.02:
                vest_mask[i] = True
            if 0.345 <= zf <= 0.545 and w_hand < 0.02 and abs(co.x) < 0.27:
                shorts_mask[i] = True

        def vest_col(u, v, sz):
            grain = make_fabric_grain(u, v, sz, 0.036)
            rgb = np.broadcast_to(top_base, (sz, sz, 3)).copy()
            dist_c = np.abs(u - 0.5)
            # Curved ergonomic volcanic-orange side-rib panels + subtle flatlock seam lines
            side_x = 0.25 + 0.035 * np.sin(v * np.pi)
            side_dist = np.abs(dist_c - side_x)
            side_panel = (1.0 - smoothstep_np(0.016, 0.024, side_dist)) * smoothstep_np(0.05, 0.12, v) * smoothstep_np(0.90, 0.80, v)
            seam = (1.0 - smoothstep_np(0.002, 0.0055, np.abs(dist_c - (side_x - 0.026)))) * smoothstep_np(0.04, 0.10, v) * smoothstep_np(0.90, 0.82, v)
            collar = smoothstep_np(0.935, 0.960, v)
            hem = 1.0 - smoothstep_np(0.020, 0.045, v)
            rgb = blend_rgb(rgb, top_base * 0.78, np.maximum(seam * 0.75, np.maximum(collar, hem * 0.85)))
            rgb = blend_rgb(rgb, top_acc, side_panel)
            return rgb * grain[:, :, None]

        def shorts_col(u, v, sz):
            grain = make_fabric_grain(u, v, sz, 0.050)
            rgb = np.broadcast_to(sh_base, (sz, sz, 3)).copy()
            dist_c = np.abs(u - 0.5)
            waist = smoothstep_np(0.88, 0.91, v)
            side_stripe = (1.0 - smoothstep_np(0.015, 0.022, np.abs(dist_c - 0.405))) * smoothstep_np(0.03, 0.06, v) * smoothstep_np(0.90, 0.86, v)
            # Clean front tied drawstring cords + center knot
            cord_l = (1.0 - smoothstep_np(0.0025, 0.0055, np.abs(u - 0.486))) * smoothstep_np(0.73, 0.75, v) * smoothstep_np(0.92, 0.90, v)
            cord_r = (1.0 - smoothstep_np(0.0025, 0.0055, np.abs(u - 0.514))) * smoothstep_np(0.74, 0.76, v) * smoothstep_np(0.92, 0.90, v)
            knot = 1.0 - smoothstep_np(0.008, 0.014, np.sqrt((u - 0.5) ** 2 + ((v - 0.895) * 1.4) ** 2))
            drawstring = np.maximum(np.maximum(cord_l, cord_r), knot)
            hem = 1.0 - smoothstep_np(0.030, 0.058, v)
            rgb = blend_rgb(rgb, sh_base * 0.72, waist)
            rgb = blend_rgb(rgb, sh_base * 0.68, hem)
            rgb = blend_rgb(rgb, sh_acc, np.maximum(side_stripe, drawstring * 0.95))
            return rgb * grain[:, :, None]

        g1 = extract_garment_mesh(body_obj, arm_obj, f"{rider['id']}_vest", vest_mask, offset_dist=0.0052, color_fn=vest_col, roughness=0.72, tex_size=1024)
        g2 = extract_garment_mesh(body_obj, arm_obj, f"{rider['id']}_shorts", shorts_mask, flare_fn=loose_shorts_flare, color_fn=shorts_col, roughness=0.80, tex_size=1024)
        garments.extend([g for g in (g1, g2) if g])

        # Mark strictly interior vertices covered (keep collar/armhole/hem border intact!)
        for i, co in enumerate(coords):
            zf = zfrac(co)
            if vest_mask[i] and 0.53 <= zf and co.z <= neck_base_z - 0.028 * native_height and abs(co.x) < 0.12:
                covered_skin[i] = True
            if shorts_mask[i] and 0.365 <= zf <= 0.50:
                covered_skin[i] = True

    elif outfit == "marcus_rashguard_shorts":
        # Long-sleeve Sunburst Gold rashguard + loose above-knee navy boardshorts (clean bare hands!)
        top_mask = [False] * n_verts
        shorts_mask = [False] * n_verts
        for i, co in enumerate(coords):
            zf = zfrac(co)
            vd = vds[i]
            w_hand = weight_sum(vd, hand_bones)
            if 0.505 <= zf and in_crew_collar(co, vd, mock_extra=0.006) and w_hand < 0.02:
                top_mask[i] = True
            if 0.345 <= zf <= 0.545 and w_hand < 0.02 and abs(co.x) < 0.27:
                shorts_mask[i] = True

        def rash_col(u, v, sz):
            grain = make_fabric_grain(u, v, sz, 0.036)
            rgb = np.broadcast_to(top_base, (sz, sz, 3)).copy()
            dist_c = np.abs(u - 0.5)
            # Sleek curved sunburst-gold ergonomic side-rib & raglan shoulder seam contours
            rib_x = 0.145 + 0.028 * np.sin((v - 0.15) * 4.2)
            rib_stripe = (1.0 - smoothstep_np(0.011, 0.018, np.abs(dist_c - rib_x))) * smoothstep_np(0.07, 0.14, v) * smoothstep_np(0.86, 0.78, v)
            raglan_line = 0.145 + (v - 0.62) * 0.36
            shoulder_band = (1.0 - smoothstep_np(0.012, 0.020, np.abs(dist_c - raglan_line))) * smoothstep_np(0.60, 0.68, v) * smoothstep_np(0.95, 0.88, v)
            seam = (1.0 - smoothstep_np(0.002, 0.0055, np.abs(dist_c - (rib_x - 0.022)))) * smoothstep_np(0.08, 0.14, v) * smoothstep_np(0.84, 0.76, v)
            collar = smoothstep_np(0.925, 0.955, v)
            hem = 1.0 - smoothstep_np(0.022, 0.045, v)
            rgb = blend_rgb(rgb, top_base * 0.70, np.maximum(seam * 0.65, np.maximum(collar, hem * 0.85)))
            rgb = blend_rgb(rgb, top_acc, np.maximum(rib_stripe, shoulder_band * 0.92))
            return rgb * grain[:, :, None]

        def m_shorts_col(u, v, sz):
            grain = make_fabric_grain(u, v, sz, 0.050)
            rgb = np.broadcast_to(sh_base, (sz, sz, 3)).copy()
            dist_c = np.abs(u - 0.5)
            waist = smoothstep_np(0.88, 0.91, v)
            stripe = (1.0 - smoothstep_np(0.015, 0.022, np.abs(dist_c - 0.405))) * smoothstep_np(0.03, 0.06, v) * smoothstep_np(0.90, 0.86, v)
            cord_l = (1.0 - smoothstep_np(0.0025, 0.0055, np.abs(u - 0.486))) * smoothstep_np(0.73, 0.75, v) * smoothstep_np(0.92, 0.90, v)
            cord_r = (1.0 - smoothstep_np(0.0025, 0.0055, np.abs(u - 0.514))) * smoothstep_np(0.74, 0.76, v) * smoothstep_np(0.92, 0.90, v)
            knot = 1.0 - smoothstep_np(0.008, 0.014, np.sqrt((u - 0.5) ** 2 + ((v - 0.895) * 1.4) ** 2))
            drawstring = np.maximum(np.maximum(cord_l, cord_r), knot)
            hem = 1.0 - smoothstep_np(0.030, 0.058, v)
            rgb = blend_rgb(rgb, sh_base * 0.72, waist)
            rgb = blend_rgb(rgb, sh_base * 0.68, hem)
            rgb = blend_rgb(rgb, sh_acc, np.maximum(stripe, drawstring * 0.92))
            return rgb * grain[:, :, None]

        g1 = extract_garment_mesh(body_obj, arm_obj, f"{rider['id']}_rashguard", top_mask, offset_dist=0.0042, color_fn=rash_col, roughness=0.58, tex_size=1024)
        g2 = extract_garment_mesh(body_obj, arm_obj, f"{rider['id']}_shorts", shorts_mask, flare_fn=loose_shorts_flare, color_fn=m_shorts_col, roughness=0.78, tex_size=1024)
        garments.extend([g for g in (g1, g2) if g])

        for i, co in enumerate(coords):
            zf = zfrac(co)
            vd = vds[i]
            if top_mask[i] and 0.53 <= zf and co.z <= neck_base_z - 0.028 * native_height and weight_sum(vd, ("hand_l", "hand_r")) < 0.05 and weight_sum(vd, head_bones) < 0.20:
                covered_skin[i] = True
            if shorts_mask[i] and 0.365 <= zf <= 0.50:
                covered_skin[i] = True

    elif outfit == "maya_full_wetsuit":
        # Modest full-body long-sleeve, full-length surf wetsuit (mock neck to wrists & ankles, clean bare hands!)
        suit_mask = [False] * n_verts
        for i, co in enumerate(coords):
            zf = zfrac(co)
            vd = vds[i]
            w_hand = weight_sum(vd, hand_bones)
            if 0.055 <= zf and in_crew_collar(co, vd, mock_extra=0.010) and w_hand < 0.02:
                suit_mask[i] = True

        def wetsuit_col(u, v, sz):
            grain = make_fabric_grain(u, v, sz, 0.032)
            rgb = np.broadcast_to(top_base, (sz, sz, 3)).copy()
            dist_c = np.abs(u - 0.5)
            # Graceful curved hourglass aqua-teal & coral-pink ergonomic surf contours (zero boxy rectangles!)
            cx = 0.135 + 0.038 * np.cos((v - 0.62) * 5.0)
            teal_mask = (1.0 - smoothstep_np(0.012, 0.019, np.abs(dist_c - cx))) * smoothstep_np(0.45, 0.50, v) * smoothstep_np(0.89, 0.84, v)
            coral_mask = (1.0 - smoothstep_np(0.009, 0.016, np.abs(dist_c - (cx + 0.026)))) * smoothstep_np(0.47, 0.52, v) * smoothstep_np(0.79, 0.72, v)
            leg_x = 0.215 + 0.022 * np.sin(v * 6.5)
            leg_stripe = (1.0 - smoothstep_np(0.008, 0.014, np.abs(dist_c - leg_x))) * smoothstep_np(0.04, 0.09, v) * smoothstep_np(0.47, 0.41, v)
            seam = (1.0 - smoothstep_np(0.002, 0.005, np.abs(dist_c - (cx - 0.018)))) * smoothstep_np(0.44, 0.49, v) * smoothstep_np(0.90, 0.85, v)
            # Soft rounded matte-charcoal reinforced knee panels
            knee_d = np.sqrt(((dist_c - 0.095) / 0.075) ** 2 + ((v - 0.215) / 0.048) ** 2)
            knee_pad = 1.0 - smoothstep_np(0.78, 1.05, knee_d)
            collar = smoothstep_np(0.945, 0.968, v)
            cuff_hem = 1.0 - smoothstep_np(0.018, 0.036, v)
            rgb = blend_rgb(rgb, top_base * 0.74, np.maximum(knee_pad * 0.88, seam * 0.65))
            rgb = blend_rgb(rgb, top_base * 0.76, np.maximum(collar, cuff_hem * 0.85))
            rgb = blend_rgb(rgb, top_acc, teal_mask)
            rgb = blend_rgb(rgb, sh_base, np.maximum(coral_mask, leg_stripe * 0.92))
            return rgb * grain[:, :, None]

        g1 = extract_garment_mesh(body_obj, arm_obj, f"{rider['id']}_wetsuit", suit_mask, offset_dist=0.0040, color_fn=wetsuit_col, roughness=0.78, tex_size=1024)
        garments.extend([g for g in (g1,) if g])

        for i, co in enumerate(coords):
            zf = zfrac(co)
            vd = vds[i]
            if suit_mask[i] and 0.085 <= zf and co.z <= neck_base_z - 0.028 * native_height and weight_sum(vd, hand_bones) < 0.04 and weight_sum(vd, head_bones) < 0.15:
                covered_skin[i] = True

    delete_covered_body_faces(body_obj, covered_skin)
    return garments


def normalize_height_and_ground(arm_obj, objs, target_height):
    """Apply uniform scale so feet rest exactly at z = 0.0 and crown reaches target_height."""
    bpy.context.view_layer.update()
    body = objs["body"]
    zs = [v.co.z for v in body.data.vertices]
    z_min, z_max = min(zs), max(zs)
    cur_h = max(0.5, z_max - z_min)
    s = target_height / cur_h

    arm_obj.scale = (s, s, s)
    arm_obj.location = (0.0, 0.0, -z_min * s)
    bpy.context.view_layer.update()

    # Apply transforms cleanly to armature & children so rest bone coords are true meters
    bpy.ops.object.select_all(action="DESELECT")
    arm_obj.select_set(True)
    for o in objs.values():
        o.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    bpy.context.view_layer.update()
    return s


def rot_between(a, b):
    return a.normalized().rotation_difference(b.normalized()).to_matrix()


def two_bone_ik(S, W, L1, L2, pole_dir):
    d = W - S
    dist = min(max(d.length, abs(L1 - L2) + 1e-4), (L1 + L2) * 0.9985)
    dn = d.normalized()
    n = pole_dir - dn * pole_dir.dot(dn)
    if n.length < 1e-5:
        n = Vector((0.0, -1.0, 0.0)) - dn * dn.y * -1.0
    n.normalize()
    x = (L1 * L1 - L2 * L2 + dist * dist) / (2.0 * dist)
    y = math.sqrt(max(0.0, L1 * L1 - x * x))
    E = S + dn * x + n * y
    W2 = S + dn * dist
    return E, W2


def set_pb_world_rot(arm_obj, pb, target_rot_3x3, pos=None):
    parent = pb.parent
    if parent:
        m = parent.matrix.copy()
        if pos is None:
            pos = pb.matrix.to_translation()
        pb.matrix = Matrix.Translation(pos) @ target_rot_3x3.to_4x4()
    else:
        if pos is None:
            pos = pb.matrix.to_translation()
        pb.matrix = Matrix.Translation(pos) @ target_rot_3x3.to_4x4()
    bpy.context.view_layer.update()


def animate_idle_loop(arm_obj, rider, z_min=0.0, native_height=1.7):
    """Author a seamless 8-second 53-bone real 3D idle surfer animation in native MPFB space."""
    scene = bpy.context.scene
    scene.render.fps = FPS
    scene.frame_start = 1
    scene.frame_end = NUM_FRAMES

    nr = native_height / max(0.5, rider["target_height"])  # native-meter scale ratio

    pbs = arm_obj.pose.bones
    for pb in pbs:
        pb.rotation_mode = "QUATERNION"

    # Cache rest bone head/tail/rotation matrices
    rest_head = {b.name: b.head_local.copy() for b in arm_obj.data.bones}
    rest_tail = {b.name: b.tail_local.copy() for b in arm_obj.data.bones}
    rest_rot = {b.name: b.matrix_local.to_3x3().copy() for b in arm_obj.data.bones}

    # Limb lengths
    L_thigh_l = (rest_head["calf_l"] - rest_head["thigh_l"]).length
    L_calf_l = (rest_head["foot_l"] - rest_head["calf_l"]).length
    L_thigh_r = (rest_head["calf_r"] - rest_head["thigh_r"]).length
    L_calf_r = (rest_head["foot_r"] - rest_head["calf_r"]).length

    L_uarm_l = (rest_head["lowerarm_l"] - rest_head["upperarm_l"]).length
    L_larm_l = (rest_head["hand_l"] - rest_head["lowerarm_l"]).length
    L_uarm_r = (rest_head["lowerarm_r"] - rest_head["upperarm_r"]).length
    L_larm_r = (rest_head["hand_r"] - rest_head["lowerarm_r"]).length

    # Planted foot targets in relaxed athletic contrapposto stance
    foot_l_pos = Vector((0.185 * nr, -0.045 * nr, rest_head["foot_l"].z))
    foot_r_pos = Vector((-0.155 * nr, 0.035 * nr, rest_head["foot_r"].z))
    foot_l_yaw = math.radians(-12.0)
    foot_r_yaw = math.radians(14.0)

    # Ensure action exists
    if not arm_obj.animation_data:
        arm_obj.animation_data_create()
    action = bpy.data.actions.new(name=f"{rider['id']}_idle")
    arm_obj.animation_data.action = action

    # Key bones to sample
    key_bones = [
        "pelvis", "spine_01", "spine_02", "spine_03", "neck_01", "head",
        "clavicle_l", "clavicle_r",
        "thigh_l", "calf_l", "foot_l", "thigh_r", "calf_r", "foot_r",
        "upperarm_l", "lowerarm_l", "hand_l",
        "upperarm_r", "lowerarm_r", "hand_r",
        "index_01_l", "index_02_l", "middle_01_l", "middle_02_l", "ring_01_l", "pinky_01_l",
        "index_01_r", "index_02_r", "middle_01_r", "middle_02_r", "ring_01_r", "ring_02_r", "pinky_01_r", "thumb_01_r",
    ]
    key_bones = [b for b in key_bones if b in pbs]

    board_tail = Vector((rider["board_tail_x"] * nr, rider["board_tail_y"] * nr, z_min))
    # Wrist sits cleanly behind the board's rounded inner rail so fingers wrap behind rail (zero pokethrough!)
    grip_base = Vector((rider["board_rail_x"] * nr, (rider["board_tail_y"] + 0.050) * nr, z_min + rider["board_grip_z"] * nr))

    def aim_bone_rot(b_name, new_dir):
        rest_dir = (rest_tail[b_name] - rest_head[b_name]).normalized()
        return rot_between(rest_dir, new_dir) @ rest_rot[b_name]

    # Sample every 4 frames (smooth slerp in WebGL2 keeps GLB compact & silky smooth!)
    sample_frames = list(range(1, NUM_FRAMES + 1, 4))
    if sample_frames[-1] != NUM_FRAMES:
        sample_frames.append(NUM_FRAMES)

    for fr in sample_frames:
        scene.frame_set(fr)
        ph = ((fr - 1) / float(NUM_FRAMES - 1)) * math.tau  # seamless 0..2pi loop!
        seed = rider["seed"]

        # Reset pose
        for pb in pbs:
            pb.rotation_quaternion = Quaternion((1, 0, 0, 0))
            pb.location = Vector((0, 0, 0))
        bpy.context.view_layer.update()

        # Seamless looping biological motion signals with natural athletic contrapposto
        breath = math.pow(0.5 + 0.5 * math.sin(ph * 2.0 - 0.3), 1.35) * 2.0 - 0.8
        sway_x = (0.032 + math.sin(ph + 0.35 * math.sin(ph)) * 0.054) * nr
        pelvis_drop = (-0.022 - abs(sway_x / nr) * 0.16 - max(0.0, breath) * 0.002) * nr
        pelvis_yaw = math.sin(ph - 0.3) * math.radians(6.2)
        pelvis_roll = -sway_x * 1.4

        # 1. Pelvis translation & orientation
        pb_pelvis = pbs["pelvis"]
        new_pelvis_pos = rest_head["pelvis"] + Vector((sway_x, math.sin(ph * 2.0) * 0.006, pelvis_drop))
        r_pelvis = Matrix.Rotation(pelvis_yaw, 3, "Z") @ Matrix.Rotation(pelvis_roll, 3, "Y") @ rest_rot["pelvis"]
        set_pb_world_rot(arm_obj, pb_pelvis, r_pelvis, pos=new_pelvis_pos)

        # 2. Spine breathing & subtle counter-sway
        s1_pitch = math.radians(-1.2 + breath * 1.8)
        s2_pitch = math.radians(-0.8 + breath * 2.5)
        s3_pitch = math.radians(-0.4 + breath * 2.8)
        c_yaw = -pelvis_yaw * 0.65 + math.sin(ph * 1.0 + 0.9) * math.radians(4.2)
        set_pb_world_rot(arm_obj, pbs["spine_01"], Matrix.Rotation(c_yaw * 0.3, 3, "Z") @ Matrix.Rotation(s1_pitch, 3, "X") @ rest_rot["spine_01"])
        set_pb_world_rot(arm_obj, pbs["spine_02"], Matrix.Rotation(c_yaw * 0.6, 3, "Z") @ Matrix.Rotation(s2_pitch, 3, "X") @ rest_rot["spine_02"])
        set_pb_world_rot(arm_obj, pbs["spine_03"], Matrix.Rotation(c_yaw, 3, "Z") @ Matrix.Rotation(s3_pitch, 3, "X") @ rest_rot["spine_03"])

        # 3. Clavicles / shoulders gently rising on inhale
        sh_lift = math.radians(breath * 2.2)
        set_pb_world_rot(arm_obj, pbs["clavicle_l"], Matrix.Rotation(sh_lift, 3, "Y") @ rest_rot["clavicle_l"])
        set_pb_world_rot(arm_obj, pbs["clavicle_r"], Matrix.Rotation(-sh_lift, 3, "Y") @ rest_rot["clavicle_r"])

        # 4. Real 3D Head & Neck look-around (looking gently across ocean horizon and back to viewer)
        head_yaw = math.sin(ph + 0.5) * math.radians(18.5) + math.sin(ph * 2.0 - 0.8) * math.radians(5.5)
        head_pitch = math.sin(ph * 2.0 + 1.2) * math.radians(4.6) + math.radians(breath * 1.3)
        head_roll = math.sin(ph - 0.6) * math.radians(3.4)
        set_pb_world_rot(
            arm_obj, pbs["neck_01"],
            Matrix.Rotation(head_yaw * 0.38, 3, "Z") @ Matrix.Rotation(head_pitch * 0.4, 3, "X") @ rest_rot["neck_01"]
        )
        set_pb_world_rot(
            arm_obj, pbs["head"],
            Matrix.Rotation(head_yaw, 3, "Z") @ Matrix.Rotation(head_pitch, 3, "X") @ Matrix.Rotation(head_roll, 3, "Y") @ rest_rot["head"]
        )

        # 5. Analytic 2-bone IK for BOTH legs — feet strictly locked flat on z = 0.0!
        for side, f_pos, f_yaw, L1, L2 in [
            ("l", foot_l_pos, foot_l_yaw, L_thigh_l, L_calf_l),
            ("r", foot_r_pos, foot_r_yaw, L_thigh_r, L_calf_r),
        ]:
            th_pb = pbs[f"thigh_{side}"]
            ca_pb = pbs[f"calf_{side}"]
            ft_pb = pbs[f"foot_{side}"]
            S = th_pb.matrix.to_translation()
            pole = Vector((0.18 if side == "l" else -0.18, -1.0, 0.0)).normalized()
            E, W2 = two_bone_ik(S, f_pos, L1, L2, pole)
            set_pb_world_rot(arm_obj, th_pb, aim_bone_rot(f"thigh_{side}", E - S))
            set_pb_world_rot(arm_obj, ca_pb, aim_bone_rot(f"calf_{side}", W2 - E))
            set_pb_world_rot(arm_obj, ft_pb, Matrix.Rotation(f_yaw, 3, "Z") @ rest_rot[f"foot_{side}"])

        # 6. Free LEFT arm — relaxed hang at side with natural breathing elbow bend & counter-sway
        S_l = pbs["upperarm_l"].matrix.to_translation()
        l_swing_y = -0.065 + math.sin(ph + 0.9) * 0.030
        l_swing_x = 0.145 + math.sin(ph + 0.2) * 0.018 + breath * 0.008
        l_wrist = Vector((S_l.x + l_swing_x * 0.45, S_l.y + l_swing_y, S_l.z - (L_uarm_l + L_larm_l) * 0.885))
        E_l, W_l = two_bone_ik(S_l, l_wrist, L_uarm_l, L_larm_l, Vector((0.55, 0.80, -0.15)).normalized())
        set_pb_world_rot(arm_obj, pbs["upperarm_l"], aim_bone_rot("upperarm_l", E_l - S_l))
        set_pb_world_rot(arm_obj, pbs["lowerarm_l"], aim_bone_rot("lowerarm_l", W_l - E_l))
        set_pb_world_rot(arm_obj, pbs["hand_l"], aim_bone_rot("hand_l", Vector((0.02, -0.22, -1.0)).normalized()))

        # Subtle relaxed left finger curl
        curl_l = math.radians(24.0 + breath * 3.5)
        for fn in ("index_01_l", "index_02_l", "middle_01_l", "middle_02_l", "ring_01_l", "pinky_01_l"):
            if fn in pbs:
                pbs[fn].rotation_quaternion = Quaternion(Vector((0, 1, 0)), -curl_l)

        # 7. RIGHT arm gripping the upright 3D surfboard rail cleanly!
        board_tilt = math.radians(math.sin(ph + 0.35) * 1.9 + breath * 0.45)
        grip_rel = grip_base - board_tail
        grip_now = board_tail + (Matrix.Rotation(board_tilt, 3, "Y") @ grip_rel)
        grip_now.y += math.sin(ph * 2.0) * 0.004

        S_r = pbs["upperarm_r"].matrix.to_translation()
        E_r, W_r = two_bone_ik(S_r, grip_now, L_uarm_r, L_larm_r, Vector((-0.32, 0.90, -0.30)).normalized())
        set_pb_world_rot(arm_obj, pbs["upperarm_r"], aim_bone_rot("upperarm_r", E_r - S_r))
        set_pb_world_rot(arm_obj, pbs["lowerarm_r"], aim_bone_rot("lowerarm_r", W_r - E_r))
        set_pb_world_rot(arm_obj, pbs["hand_r"], aim_bone_rot("hand_r", Vector((-0.25, -0.45, -0.85)).normalized()))

        # Natural right hand curl clasping surfboard's rounded rail
        for fn, ang in [
            ("index_01_r", 58), ("index_02_r", 64),
            ("middle_01_r", 62), ("middle_02_r", 68),
            ("ring_01_r", 64), ("ring_02_r", 66),
            ("pinky_01_r", 58), ("thumb_01_r", 36),
        ]:
            if fn in pbs:
                pbs[fn].rotation_quaternion = Quaternion(Vector((0, 1, 0)), math.radians(ang))

        bpy.context.view_layer.update()

        for bn in key_bones:
            pb = pbs[bn]
            pb.keyframe_insert(data_path="rotation_quaternion", frame=fr)
            if bn == "pelvis":
                pb.keyframe_insert(data_path="location", frame=fr)


def render_portrait_thumb(arm_obj, rider):
    """Render a crisp 256x256 coastal-lit portrait thumbnail matching the exact 3D rider."""
    scene = bpy.context.scene
    scene.frame_set(1)
    bpy.context.view_layer.update()

    head_pos = arm_obj.matrix_world @ arm_obj.pose.bones["head"].head
    cam_data = bpy.data.cameras.new("ThumbCam")
    cam_data.lens = 58
    cam_obj = bpy.data.objects.new("ThumbCam", cam_data)
    scene.collection.objects.link(cam_obj)
    cam_obj.location = Vector((0.12, -1.28, head_pos.z - 0.08))
    direction = (head_pos + Vector((0.0, 0.0, -0.05))) - cam_obj.location
    cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam_obj

    # Coastal daylight studio lighting
    world = bpy.data.worlds.new("ThumbWorld")
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.04, 0.14, 0.24, 1.0)
        bg.inputs["Strength"].default_value = 0.9
    scene.world = world

    sun_d = bpy.data.lights.new("SunKey", "SUN")
    sun_d.energy = 3.8
    sun_d.color = (1.0, 0.90, 0.74)
    sun = bpy.data.objects.new("SunKey", sun_d)
    sun.rotation_euler = (math.radians(52), math.radians(12), math.radians(28))
    scene.collection.objects.link(sun)

    fill_d = bpy.data.lights.new("SkyFill", "AREA")
    fill_d.energy = 38.0 if rider["id"] == "marcus" else 28.0
    fill_d.color = (0.68, 0.86, 1.0) if rider["id"] == "marcus" else (0.62, 0.84, 1.0)
    fill_d.size = 1.6
    fill = bpy.data.objects.new("SkyFill", fill_d)
    fill.location = Vector((-1.1, -1.0, head_pos.z + 0.4))
    fill.rotation_euler = (head_pos - fill.location).to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(fill)

    rim_d = bpy.data.lights.new("Rim", "AREA")
    rim_d.energy = 35.0
    rim_d.color = (1.0, 0.92, 0.78)
    rim_d.size = 1.0
    rim = bpy.data.objects.new("Rim", rim_d)
    rim.location = Vector((0.8, 0.85, head_pos.z + 0.5))
    rim.rotation_euler = (head_pos - rim.location).to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(rim)

    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = 256
    scene.render.resolution_y = 256
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "WEBP"
    scene.render.image_settings.quality = 88
    out_thumb = os.path.join(OUT_DIR, f"{rider['id']}-thumb.webp")
    scene.render.filepath = out_thumb
    bpy.ops.render.render(write_still=True)

    # Also render a full-body verification still to scratch dir
    cam_obj.location = Vector((0.18, -3.55, head_pos.z * 0.56))
    direction = Vector((0.0, 0.0, head_pos.z * 0.52)) - cam_obj.location
    cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    scene.render.resolution_x = 420
    scene.render.resolution_y = 620
    scene.render.filepath = os.path.join(SCRATCH_DIR, f"fullbody_{rider['id']}.png")
    bpy.ops.render.render(write_still=True)

    # Clean up camera & lights before GLB export
    for o in (cam_obj, sun, fill, rim):
        bpy.data.objects.remove(o, do_unlink=True)


def build_one_rider(rider):
    print(f"=== Building 3D rider: {rider['id']} ===")
    reset_scene()
    os.makedirs(TEX_TMP_DIR, exist_ok=True)
    os.makedirs(OUT_DIR, exist_ok=True)

    HumanService = _svc("humanservice").HumanService
    TargetService = _svc("targetservice").TargetService

    macro = TargetService.get_default_macro_info_dict()
    for k, v in rider["macro"].items():
        macro[k] = v

    base = HumanService.create_human(scale=0.1, macro_detail_dict=macro)
    arm = HumanService.add_builtin_rig(base, "game_engine", import_weights=True)
    objs = {"body": base}

    # Add anatomical face/head assets (use single-shell low-poly eyes for crisp white sclera + iris!)
    hair_choice = rider["hair"]
    if not asset_path("hair", hair_choice) and hair_choice == "long01":
        hair_choice = "long02"
    for kind, aname, atype in [
        ("eyes", "low-poly", "Eyes"),
        ("eyebrows", "eyebrow001", "Eyebrows"),
        ("eyelashes", "eyelashes01", "Eyelashes"),
        ("teeth", "teeth_base", "Teeth"),
        ("hair", hair_choice, "Hair"),
    ]:
        p = asset_path(kind, aname)
        if p:
            ob = HumanService.add_mhclo_asset(p, base, asset_type=atype, material_type="MAKESKIN", subdiv_levels=0)
            objs[kind] = ob

    # Bake ALL MPFB macro shape keys (gender, muscle, weight, height, proportions, race)
    # straight into base.data.vertices so body, garments, rig, and face assets share EXACT 1:1 space!
    TargetService.bake_targets(base)

    # Gently boost Brock's surfer hair crown volume for natural windblown loft
    if rider["id"] == "brock" and "hair" in objs:
        h_obj = objs["hair"]
        h_verts = h_obj.data.vertices
        if len(h_verts) > 0:
            center = sum((v.co for v in h_verts), Vector((0.0, 0.0, 0.0))) / len(h_verts)
            for v in h_verts:
                if v.co.z > center.z - 0.04:
                    d = v.co - center
                    v.co = center + Vector((d.x * 1.035, d.y * 1.035, d.z * 1.045))
            h_obj.data.update()

    # Skin texture & warm sunlit coastal tan
    HumanService.set_character_skin(skin_path(rider["skin"]), base, skin_type="MAKESKIN")
    skin_src = find_first_image(base)
    if skin_src is not None:
        warm_img = make_image_copy(
            skin_src,
            os.path.join(TEX_TMP_DIR, f"{rider['id']}_skin.png"),
            size=1024,
            tint=rider["skin_warmth"],
            bright=rider["skin_bright"],
            is_hair=False,
        )
        base.data.materials.clear()
        base.data.materials.append(make_solid_mat(f"Skin_{rider['id']}", (1.0, 1.0, 1.0), roughness=0.52, img=warm_img))

    # Hair, brows, lashes, eyes clean glTF PBR materials
    if "hair" in objs:
        h_src = find_first_image(objs["hair"])
        if h_src is not None:
            h_img = make_image_copy(
                h_src,
                os.path.join(TEX_TMP_DIR, f"{rider['id']}_hair.png"),
                size=1024,
                tint=rider["hair_tint"],
                is_hair=True,
            )
            objs["hair"].data.materials.clear()
            objs["hair"].data.materials.append(make_solid_mat(f"Hair_{rider['id']}", (1.0, 1.0, 1.0), roughness=0.62, img=h_img, alpha_blend=True))

    if "eyebrows" in objs:
        b_src = find_first_image(objs["eyebrows"])
        if b_src is not None:
            b_img = make_image_copy(b_src, os.path.join(TEX_TMP_DIR, f"{rider['id']}_brow.png"), size=512, tint=rider["brow_tint"], is_hair=True)
            objs["eyebrows"].data.materials.clear()
            objs["eyebrows"].data.materials.append(make_solid_mat(f"HairBrow_{rider['id']}", (1.0, 1.0, 1.0), roughness=0.72, img=b_img, alpha_blend=True))

    if "eyelashes" in objs:
        l_src = find_first_image(objs["eyelashes"])
        if l_src is not None:
            l_img = make_image_copy(l_src, os.path.join(TEX_TMP_DIR, f"{rider['id']}_lash.png"), size=512, tint=(0.05, 0.04, 0.03), is_hair=True)
            objs["eyelashes"].data.materials.clear()
            objs["eyelashes"].data.materials.append(make_solid_mat(f"HairLash_{rider['id']}", (1.0, 1.0, 1.0), roughness=0.68, img=l_img, alpha_blend=True))

    if "eyes" in objs:
        e_src = find_first_image(objs["eyes"])
        if e_src is not None:
            e_img = make_image_copy(e_src, os.path.join(TEX_TMP_DIR, f"{rider['id']}_eye.png"), size=512, tint=(1.0, 1.0, 1.0), bright=1.0)
            objs["eyes"].data.materials.clear()
            objs["eyes"].data.materials.append(make_solid_mat(f"Eye_{rider['id']}", (1.0, 1.0, 1.0), roughness=0.06, img=e_img))

    if "teeth" in objs:
        objs["teeth"].data.materials.clear()
        objs["teeth"].data.materials.append(make_solid_mat(f"Teeth_{rider['id']}", (0.86, 0.83, 0.77), roughness=0.28))

    # Bake calm neutral face & real 3D 'Blink' morph key + transfer to lashes (before deleting helper verts!)
    blink_delta = bake_expression_into_basis(base)
    transfer_blink_to_eyelashes(base, objs.get("eyelashes"), blink_delta)

    # Permanently strip MPFB HelperGeometry/JointCubes (never leak hidden cages into GLB or garments!)
    strip_helper_geometry(base)

    # Measure exact cleaned body bounds in native MPFB meters (zero double-scaling of children!)
    zs = [v.co.z for v in base.data.vertices]
    z_min, z_max = min(zs), max(zs)
    native_height = max(0.5, z_max - z_min)

    # Create modest full-coverage 3D surfwear & delete strictly interior covered skin
    garments = build_outfit(rider, base, arm, z_min=z_min, native_height=native_height)
    for i, g in enumerate(garments):
        objs[f"garment_{i}"] = g

    # Author seamless 8-second real 3D skeletal idle loop in native MPFB space
    animate_idle_loop(arm, rider, z_min=z_min, native_height=native_height)

    # Render matching coastal-lit portrait thumbnail AND full-body verification still in Blender EEVEE
    render_portrait_thumb(arm, rider)

    # Export compact GLB with WebP textures, skinning, Blink morph, and idle animation
    out_glb = os.path.join(OUT_DIR, f"{rider['id']}.glb")
    bpy.ops.object.select_all(action="DESELECT")
    arm.select_set(True)
    for o in objs.values():
        o.select_set(True)
    bpy.context.view_layer.objects.active = arm

    bpy.ops.export_scene.gltf(
        filepath=out_glb,
        export_format="GLB",
        use_selection=True,
        export_apply=False,
        export_yup=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_image_format="WEBP",
        export_image_quality=82,
        export_skins=True,
        export_all_influences=False,
        export_def_bones=False,
        export_animations=True,
        export_animation_mode="ACTIONS",
        export_nla_strips=False,
        export_optimize_animation_size=True,
        export_morph=True,
        export_morph_normal=False,
        export_morph_tangent=False,
    )

    fsize = os.path.getsize(out_glb)
    total_verts = sum(len(o.data.vertices) for o in objs.values() if o.type == "MESH")
    print(f"EXPORTED {out_glb}: {fsize/1024/1024:.2f} MB, {total_verts} verts")

    return {
        "id": rider["id"],
        "name": rider["name"],
        "targetHeight": rider["target_height"],
        "nativeHeight": round(float(native_height), 4),
        "yOffset": round(float(-z_min), 4),
        # Convert Blender (x, y, z) -> glTF/WebGL (x, z, -y)
        "boardTail": [rider["board_tail_x"], 0.0, -rider["board_tail_y"]],
        "boardScale": rider["board_scale"],
        "boardHeight": rider["board_height"],
        "boardRailX": rider["board_rail_x"],
        "boardGripY": rider["board_grip_z"],
        "glbBytes": fsize,
        "verts": total_verts,
    }


def main():
    meta = {}
    for rider in RIDERS:
        info = build_one_rider(rider)
        meta[rider["id"]] = info

    meta_path = os.path.join(OUT_DIR, "riders_meta.json")
    with open(meta_path, "w") as f:
        json.dump(meta, f, indent=2)
    print(f"SAVED META: {meta_path}")


if __name__ == "__main__":
    main()
