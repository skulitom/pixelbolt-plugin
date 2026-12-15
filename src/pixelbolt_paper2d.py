# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Pixelbolt maintainers
"""Pixelbolt's optional Paper2D guide importer. Run inside the Unreal Editor.

py C:/art/pixelbolt_paper2d.py C:/art/hero.atlas.json /Game/Art/Hero --sockets
Use --plan for a read-only comparison. Each import needs a new folder.
Enable the Paper2D and Python Editor Script plugins. The normal and emission
slots are data for your own material. Standard unlit materials stay in place.
"""
import argparse
import functools
import hashlib
import json
import math
from pathlib import Path
import re
import struct
import sys

if __name__ != "__main__" and "unreal" not in sys.modules:
    unreal = None  # Portable preflight and plan tests
else:
    import unreal


def require(ok, message):
    if not ok:
        raise ValueError(message)


def integer(value, low, high):
    return type(value) is int and low <= value <= high


def point(value, label):
    require(isinstance(value, dict) and all(integer(value.get(k), -65536, 65536) for k in "xy"),
            "Expected full-frame integer pixels at " + label)
    return value["x"], value["y"]


def socket_plan(atlas):
    result = {}
    for key, frame in atlas["frames"].items():
        seen, sockets = set(), []
        points = frame.get("points", {})
        require(isinstance(points, dict) and len(points) <= 64, "Invalid points at " + key)
        for name, value in points.items():
            require(re.fullmatch(r"[A-Za-z][A-Za-z0-9_-]{0,63}", name) and name.casefold() != "none"
                    and name.casefold() not in seen, "Reserved or duplicate socket at " + key)
            seen.add(name.casefold())
            require(not frame.get("rotated"), "Rotated frame " + key)
            ax, ay = point(frame.get("anchorPx"), key + ".anchorPx")
            x, y = point(value, key + "." + name)
            sockets.append((name, (x - ax, 0, ay - y)))
        result[key] = sockets
    return result


def unique(pairs):
    data = {}
    for key, value in pairs:
        require(key not in data, "Repeated JSON key " + key)
        data[key] = value
    return data


def load(path):
    require(path.stat().st_size <= 16777216, "Oversized JSON " + path.name)
    return json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=unique)


def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1048576), b""):
            h.update(block)
    return h.hexdigest()


def texture_file(parent, name, dimensions):
    require(isinstance(name, str) and re.fullmatch(r"[A-Za-z0-9_-][A-Za-z0-9_.-]*\.png", name),
            "Expected a PNG beside the atlas")
    file = (parent / name).resolve(strict=True)
    require(file.parent == parent and file.is_file() and file.stat().st_size <= 268435456, "Invalid local sheet " + name)
    with file.open("rb") as stream:
        header = stream.read(24)
    require(header[:16] == b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR" and struct.unpack(">II", header[16:]) == dimensions,
            "PNG dimensions disagree at " + name)
    return file


def preflight(path, folder, sockets=False, ppu=None):
    path = Path(path).resolve(strict=True)
    require(re.fullmatch(r"/Game/(?:[A-Za-z0-9_]+/)*[A-Za-z0-9_]+", folder) and len(folder) < 150,
            "Use a new folder under /Game")
    require(ppu is None or ppu in (0.5, 1, 2), "Expected 0.5, 1 or 2 pixels per unit")
    require(re.fullmatch(r"[A-Za-z0-9_-]+\.atlas\.json", path.name), "Expected name.atlas.json")
    name = path.name[:-11]
    atlas = load(path)
    meta, frames, animations = atlas["meta"], atlas["frames"], atlas["animations"]
    require(isinstance(frames, dict) and 0 < len(frames) <= 256 and isinstance(animations, dict)
            and 0 < len(animations) <= 256, "Expected 1–256 frames and clips")
    width, height = size = tuple(meta["size"][k] for k in "wh")
    require(all(integer(n, 1, 16384) for n in size) and width*height <= 67108864, "Invalid sheet size")
    image = texture_file(path.parent, meta["image"], size)
    hashes = {path.name: digest(path), image.name: digest(image)}
    manifest = path.with_name(name + ".paper2d.json")
    slots = []
    if manifest.exists():
        require(manifest.resolve().parent == path.parent, "Manifest outside source folder")
        info = load(manifest)
        slots = info["slots"]
        require(info["version"] == 1 and info["atlas"] == path.name and info["geometry"] == "colour" and
                info["normal"] == "RGB +X right, +Y down, +Z toward camera" and
                info["emission"] == "sRGB, straight alpha" and isinstance(slots, list) and
                slots in ([], [name + ".normal.png"], [name + ".normal.png", name + ".emissive.png"]),
                "Unexpected pass order or manifest")
        for file in slots:
            hashes[file] = digest(texture_file(path.parent, file, size))
        require(info["hashes"] == hashes, "Stale or independently packed texture or atlas")
        hashes[manifest.name] = digest(manifest)
    keys, books = set(), {}
    for key, entry in frames.items():
        require(0 < len(key) <= 128 and asset_name(key).casefold() not in keys and not entry.get("rotated"),
                "Colliding or rotated frame " + key)
        keys.add(asset_name(key).casefold())
        require(integer(entry.get("duration"), 1, 60000), "Expected whole milliseconds at " + key)
        rect = entry["frame"]
        for axis, dim, side in zip("xy", "wh", size):
            require(integer(rect[axis], 0, side-1) and integer(rect[dim], 1, side-rect[axis]), "Invalid UV at " + key)
            box, full = entry["spriteSourceSize"], entry["sourceSize"]
            require(integer(full[dim], 1, 65536) and integer(box[axis], 0, full[dim]-rect[dim])
                    and box[dim] == rect[dim], "Invalid crop at " + key)
    keys.clear()
    total = 0
    for label, entry in animations.items():
        old = isinstance(entry, list)
        names = entry if old else entry["frames"]
        loop = atlas.get("loops", {}).get(label, True) if old else entry.get("loop", True)
        title = asset_name(name + "_" + label)
        require(0 < len(label) <= 128 and title.casefold() not in keys, "Colliding animation " + label)
        keys.add(title.casefold())
        require(type(loop) is bool and isinstance(names, list) and names and
                all(isinstance(k, str) and k in frames for k in names), "Missing frame or invalid clip " + label)
        total += len(names)
        require(total <= 65536, "Too many occurrences")
        holds = [frames[k]["duration"] for k in names]
        step = functools.reduce(math.gcd, holds)
        require(sum(holds)//step < 2**31, "Flipbook run overflow")
        books[title] = dict(loop=loop, step=step, keys=[[k, h//step] for k, h in zip(names, holds)])
    points = socket_plan(atlas) if sockets else {k: [] for k in frames}
    return dict(version=1, folder=folder, atlas=atlas, hashes=hashes, books=books, points=points, ppu=ppu, slots=slots)


def asset_name(text):
    return re.sub(r"[^A-Za-z0-9_-]", "_", text) or "unnamed"


def import_sheet(atlas_path, folder):
    task = unreal.AssetImportTask()
    task.set_editor_property("filename", atlas_path)
    task.set_editor_property("destination_path", folder)
    task.set_editor_property("automated", True)
    task.set_editor_property("replace_existing", False)
    task.set_editor_property("save", True)
    unreal.AssetToolsHelpers.get_asset_tools().import_asset_tasks([task])
    for path in task.get_editor_property("imported_object_paths"):
        asset = unreal.load_asset(path)
        if isinstance(asset, unreal.PaperSpriteSheet):
            return asset
    raise RuntimeError(
        "Paper2D's sprite sheet importer did not take %s. Is the Paper2D plugin on, and is the "
        "sheet PNG named in the atlas's meta.image beside it?" % atlas_path)


def sprites_by_frame(sheet):
    names = list(sheet.get_editor_property("sprite_names"))
    sprites = list(sheet.get_editor_property("sprites"))
    found = {}
    for name, sprite in zip(names, sprites):
        if sprite is not None and not isinstance(sprite, unreal.PaperSprite):
            sprite = unreal.load_asset(str(sprite))
        found[name] = sprite
    return found


def no_mipmaps(texture):
    before = texture.get_editor_property("mip_gen_settings")
    if before != unreal.TextureMipGenSettings.TMGS_NO_MIPMAPS:
        texture.set_editor_property("mip_gen_settings", unreal.TextureMipGenSettings.TMGS_NO_MIPMAPS)
        unreal.log("Pixelbolt: %s Mip Gen Settings %s -> NoMipmaps" % (texture.get_name(), before))


def write_flipbook(folder, name, frames, sprites, step):
    tools = unreal.AssetToolsHelpers.get_asset_tools()
    flipbook = tools.create_asset(name, folder, unreal.PaperFlipbook, unreal.PaperFlipbookFactory())
    if flipbook is None:
        raise RuntimeError("Could not create the Flipbook %s/%s" % (folder, name))
    keys = []
    for frame, time in frames:
        key = unreal.PaperFlipbookKeyFrame()
        key.set_editor_property("sprite", sprites[frame])
        key.set_editor_property("frame_run", time // step)
        keys.append(key)
    flipbook.set_editor_property("frames_per_second", 1000.0 / step)
    flipbook.set_editor_property("key_frames", keys)
    return flipbook


def get(obj, key):
    return obj.get_editor_property(key)


def import_extra(file, folder, index):
    task = unreal.AssetImportTask()
    for k, v in dict(filename=str(file), destination_path=folder+"/Maps", destination_name="Pass"+str(index),
                     automated=True, replace_existing=False, save=False).items():
        task.set_editor_property(k, v)
    unreal.AssetToolsHelpers.get_asset_tools().import_asset_tasks([task])
    paths = get(task, "imported_object_paths")
    require(len(paths) == 1, "Expected one auxiliary texture")
    tex = unreal.load_asset(paths[0])
    require(isinstance(tex, unreal.Texture2D), "Missing auxiliary texture")
    tex.set_editor_property("compression_settings", unreal.TextureCompressionSettings.TC_EDITOR_ICON)
    tex.set_editor_property("srgb", index != 0)
    tex.set_editor_property("filter", unreal.TextureFilter.TF_NEAREST)
    no_mipmaps(tex)
    return tex


def configure(sprite, key, plan, extras):
    frame = plan["atlas"]["frames"][key]
    rect, crop = frame["frame"], frame["spriteSourceSize"]
    uv, dim = get(sprite, "source_uv"), get(sprite, "source_dimension")
    require((uv.x, uv.y, dim.x, dim.y) == tuple(rect[k] for k in "xywh"), "UV mismatch at " + key)
    if plan["ppu"] is not None:
        sprite.set_editor_property("pixels_per_unreal_unit", plan["ppu"])
    if extras:
        sprite.set_editor_property("additional_source_textures", extras)
    sockets = []
    if plan["points"][key]:
        pivot = get(sprite, "custom_pivot_point")
        x, y = point(frame["anchorPx"], key)
        require((pivot.x, pivot.y) == (uv.x+x-crop["x"], uv.y+y-crop["y"]), "Pivot mismatch at " + key)
        require(not get(sprite, "sockets"), "Occupied sockets at " + key)
    for name, xyz in plan["points"][key]:
        socket = unreal.PaperSpriteSocket()
        socket.set_editor_property("socket_name", name)
        transform = unreal.Transform()
        transform.translation = unreal.Vector(*xyz)
        socket.set_editor_property("local_transform", transform)
        sockets.append(socket)
    if sockets:
        sprite.set_editor_property("sockets", sockets)


def values(sheet, plan):
    sprites = sprites_by_frame(sheet)
    require(set(sprites) == set(plan["atlas"]["frames"]), "Changed sprite mapping")
    state = {}
    textures = [get(sheet, "texture")]
    for key, sprite in sprites.items():
        require(isinstance(sprite, unreal.PaperSprite), "Missing or changed sprite " + key)
        state["sprite/"+key] = sprite.get_path_name()
        uv, dim = get(sprite, "source_uv"), get(sprite, "source_dimension")
        state["region/"+key] = [uv.x, uv.y, dim.x, dim.y]
        if plan["points"][key]:
            p = get(sprite, "custom_pivot_point")
            state["pivot/"+key] = [p.x, p.y]
        for s in get(sprite, "sockets"):
            v = get(s, "local_transform").translation
            state["socket/"+key+"/"+str(get(s, "socket_name"))] = [v.x, v.y, v.z]
        extra = list(get(sprite, "additional_source_textures"))
        require(all(isinstance(t, unreal.Texture2D) for t in extra), "Missing auxiliary texture")
        state["slots/"+key] = [t.get_path_name() for t in extra]
        if len(textures) == 1:
            textures.extend(extra)
        state["ppu/"+key] = get(sprite, "pixels_per_unreal_unit")
    for tex in textures:
        state["texture/"+tex.get_path_name()] = [str(get(tex, prop)) for prop in
            ("srgb", "filter", "mip_gen_settings", "compression_settings")]
    reverse = {s.get_path_name(): key for key, s in sprites.items()}
    for title in plan["books"]:
        book = unreal.load_asset(plan["folder"]+"/Flipbooks/"+title)
        require(isinstance(book, unreal.PaperFlipbook), "Missing flipbook " + title)
        state["book/"+title] = [get(book, "frames_per_second"), [
            [reverse[get(k, "sprite").get_path_name()], get(k, "frame_run")] for k in get(book, "key_frames")]]
    return state


def compare(base, current, desired):
    """Fields not in base remain artist-owned. Nothing here writes a package."""
    result = {}
    missing = object()
    for key in sorted(set(base) | set(desired)):
        b, c, n = [x.get(key, missing) for x in (base, current, desired)]
        if n is missing:
            action = "orphan"
        elif c is missing or b is missing:
            action = "conflict"
        elif c == n:
            action = "keep"
        elif c == b:
            action = "candidate"
        elif n == b:
            action = "preserve"
        else:
            action = "conflict"
        result[key] = dict(action=action, **{label: v for label, v in zip(("base", "current", "desired"), (b,c,n)) if v is not missing})
    return result


def intended(plan, baseline):
    desired = {k:v for k,v in baseline.items() if not k.startswith(("socket/", "book/", "region/", "pivot/"))}
    for key, sockets in plan["points"].items():
        frame = plan["atlas"]["frames"][key]
        rect, crop = frame["frame"], frame["spriteSourceSize"]
        desired["region/"+key] = [rect[k] for k in "xywh"]
        if sockets:
            desired["pivot/"+key] = [rect[k]+frame["anchorPx"][k]-crop[k] for k in "xy"]
        for name, xyz in sockets:
            desired["socket/"+key+"/"+name] = list(xyz)
        if plan["ppu"] is not None:
            desired["ppu/"+key] = plan["ppu"]
    for title, book in plan["books"].items():
        fps = struct.unpack("f", struct.pack("f", 1000.0/book["step"]))[0]
        desired["book/"+title] = [fps, book["keys"]]
    return desired


def main(argv):
    parser = argparse.ArgumentParser()
    parser.add_argument("atlas")
    parser.add_argument("folder", nargs="?")
    parser.add_argument("--sockets", action="store_true")
    parser.add_argument("--plan", action="store_true")
    parser.add_argument("--ppu", type=float)
    args = parser.parse_args(argv[1:])
    path = Path(args.atlas).resolve()
    folder = args.folder or "/Game/Pixelbolt/" + asset_name(path.name[:-11])
    plan = preflight(path, folder, args.sockets, args.ppu)
    assets = unreal.get_editor_subsystem(unreal.EditorAssetSubsystem)
    saved = Path(unreal.Paths.convert_relative_path_to_full(unreal.Paths.project_saved_dir())) / "Pixelbolt"
    record = saved / (hashlib.sha256(folder.casefold().encode()).hexdigest()+".json")
    pending = record.with_suffix(".incomplete")
    occupied = assets.does_directory_exist(folder) or assets.list_assets(folder, recursive=True, include_folder=False)
    if args.plan:
        if pending.exists() or occupied and not record.exists():
            raise RuntimeError("Incomplete import or missing baseline. Choose a fresh folder.")
        if not record.exists():
            return {"action": "create", "hashes": plan["hashes"]}
        old = load(record)
        require(old["version"] == 1 and old["folder"] == folder and old["source"] == path.name, "Unknown baseline")
        sheet = unreal.load_asset(old["sheet"])
        require(isinstance(sheet, unreal.PaperSpriteSheet) and sheet.get_path_name() == old["sheet"], "Missing or moved sheet")
        state = values(sheet, old)
        review = compare(old["values"], state, intended(plan, old["values"]))
        for key, difference in review.items():
            if key.startswith("sprite/") and difference["action"] != "keep":
                difference["action"] = "conflict"
        return dict(changed=old["hashes"] != plan["hashes"], slotsChanged=old["slots"] != plan["slots"],
                    once=[k for k,b in plan["books"].items() if not b["loop"]], fields=review)
    if occupied or pending.exists() or record.exists():
        raise RuntimeError("Destination already exists. Choose a new folder.")
    saved.mkdir(parents=True, exist_ok=True)
    with pending.open("x", encoding="utf-8") as out:
        json.dump(dict(folder=folder, hashes=plan["hashes"]), out)
    sheet = import_sheet(path.as_posix(), folder)
    sprites = sprites_by_frame(sheet)
    require(set(sprites) == set(plan["points"]) and all(sprites.values()), "Incomplete sprite mapping")
    colour = get(sheet, "texture")
    no_mipmaps(colour)
    colour.set_editor_property("filter", unreal.TextureFilter.TF_NEAREST)
    extras = [import_extra(path.parent / file, folder, i) for i, file in enumerate(plan["slots"])]
    for key, sprite in sprites.items():
        configure(sprite, key, plan, extras)
    for title, book in plan["books"].items():
        step = book["step"]
        write_flipbook(folder+"/Flipbooks", title, [(k,n*step) for k,n in book["keys"]], sprites, step)
    require(assets.save_directory(folder, only_if_is_dirty=True, recursive=True), "Save failed")
    plan.update(source=path.name, sheet=sheet.get_path_name(), values=values(sheet, plan))
    for key in sprites:
        require(plan["values"]["slots/"+key] == [t.get_path_name() for t in extras], "Texture order changed")
    require(all(digest(path.parent / file) == expected for file, expected in plan["hashes"].items()),
            "Source changed while importing")
    require(plan["values"] == intended(plan, plan["values"]), "Socket or timing readback failed")
    plan["once"] = [k for k,b in plan["books"].items() if not b["loop"]]
    with record.open("x", encoding="utf-8") as out:
        json.dump(plan, out, sort_keys=True)
    pending.unlink()
    unreal.log("Pixelbolt saved %s. Turn off component looping for %s" % (record, plan["once"]))
    return sheet


if __name__ == "__main__":
    result = main(sys.argv)
    if isinstance(result, dict):
        unreal.log(json.dumps(result, sort_keys=True))
