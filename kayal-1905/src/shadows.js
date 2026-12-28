// Soft sun shadows. three.js's PCF samples a fixed grid of nearest texels, so edges step. Replaced here (for the
// PCF type) by 12 Poisson-disk taps turned per pixel, and on High and Ultra by PCSS: a blocker search first,
// then a filter as wide as the gap between the shadow and what casts it, so a shadow is crisp where a post meets
// the ground and soft at the end of a palm's shadow, as under a real sun of finite size.
import * as THREE from 'three';

export function installSoftShadows(level) {
  if (!level) return;
  const C = THREE.ShaderChunk;
  const head = C.shadowmap_pars_fragment.indexOf('#if defined( SHADOWMAP_TYPE_PCF )', C.shadowmap_pars_fragment.indexOf('float getShadow('));
  const tail = C.shadowmap_pars_fragment.indexOf('#elif defined( SHADOWMAP_TYPE_PCF_SOFT )', head);
  if (head < 0 || tail < 0) return;
  const body = /* glsl */`#if defined( SHADOWMAP_TYPE_PCF )
      vec2 texelSize = vec2( 1.0 ) / shadowMapSize;
      const vec2 PD[12] = vec2[12]( vec2(-0.326,-0.406), vec2(-0.840,-0.074), vec2(-0.696,0.457), vec2(-0.203,0.621), vec2(0.962,-0.195), vec2(0.473,-0.480),
        vec2(0.519,0.767), vec2(0.185,-0.893), vec2(0.507,0.064), vec2(0.896,0.412), vec2(-0.322,-0.933), vec2(-0.792,-0.598) );
      float ign = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) ) * 6.2831853;
      mat2 rot = mat2( cos( ign ), sin( ign ), -sin( ign ), cos( ign ) );
      float radius = shadowRadius;
      ${level > 1 ? `
      float blk = 0.0, nb = 0.0;
      for ( int i = 0; i < 8; i ++ ) {
        float d = unpackRGBAToDepth( texture2D( shadowMap, shadowCoord.xy + rot * PD[ i ] * 7.0 * texelSize ) );
        if ( d < shadowCoord.z ) { blk += d; nb += 1.0; }
      }
      if ( nb > 0.5 ) radius = clamp( ( shadowCoord.z - blk / nb ) * 1400.0, 0.8, 9.0 );` : ''}
      float sum = 0.0;
      for ( int i = 0; i < 12; i ++ ) sum += texture2DCompare( shadowMap, shadowCoord.xy + rot * PD[ i ] * radius * texelSize, shadowCoord.z );
      shadow = sum / 12.0;
    `;
  C.shadowmap_pars_fragment = C.shadowmap_pars_fragment.slice(0, head) + body + C.shadowmap_pars_fragment.slice(tail);
}
