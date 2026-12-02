// Shapes the ground around the structures of the desert: level where a tower, a camp or a
// cave stands, dug into a basin for an oasis. The sites come from the CPU (world/sites.ts)
// as a table indexed by cell, so both sides agree on where they are.
// Requires dunes.wgsl, the SITE_* constants and shore_stretch() to be prepended.

struct SiteTable {
  sites: array<vec4f, SITE_TABLE_SIDE * SITE_TABLE_SIDE>, // xy: world position, z: ground level, w: kind
}

@group(0) @binding(4) var<uniform> site_table: SiteTable;

// GPU mirror of terrainHeight() in world/sites.ts. Keep both in sync.
fn terrain_height(p: vec2f, w: World, rounding: vec2f) -> vec2f {
  let dunes = dune_height(p, w, rounding);
  let cell = vec2i(floor(p / SITE_CELL)) & vec2i(SITE_TABLE_SIDE - 1);
  let site = site_table.sites[cell.y * SITE_TABLE_SIDE + cell.x];
  let kind = u32(site.w);
  let radius = SITE_LEVEL_RADIUS[kind];
  let reach = radius + SITE_BLEND_WIDTH[kind];
  // Around an oasis the distance stretches with the direction, so no pool comes out round.
  let offset = p - site.xy;
  var away = length(offset);
  if (kind == SITE_OASIS && away > 0.0) {
    away *= shore_stretch(offset, site.xy);
  }
  if (away >= reach) {
    return dunes;
  }
  let wanted = site.z - SITE_DIG_DEPTH[kind] * (1.0 - smoothstep(0.25 * radius, radius, away));
  return mix(vec2f(wanted), dunes, smoothstep(radius, reach, away));
}
