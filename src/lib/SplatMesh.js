import * as THREE from 'three';

// A small but real 3DGS rasteriser: Gaussians are depth-sorted on the CPU, each
// one is projected with Σ' = J W Σ Wᵀ Jᵀ in the vertex shader, and the fragments
// are alpha-blended back to front.

const TEX_WIDTH = 1024; // 4 texels per Gaussian

const vertexShader = /* glsl */ `
in uint aIndex;
uniform sampler2D uData;
uniform vec2 uViewport;
uniform float uPoint, uPointPx, uSize;
out vec2 vR;
out vec4 vColor;

vec4 texel(int i) { return texelFetch(uData, ivec2(i % ${TEX_WIDTH}, i / ${TEX_WIDTH}), 0); }

void main() {
    int i = int(aIndex) * 4;
    vec4 a = texel(i), b = texel(i + 1), c = texel(i + 2), d = texel(i + 3);
    vec4 cam = modelViewMatrix * vec4(a.xyz, 1.0);
    vR = vec2(0.0);
    vColor = vec4(d.rgb, a.w);
    if (cam.z > -0.05) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }

    // W Σ Wᵀ
    mat3 S = mat3(b.x, b.y, b.z,  b.y, b.w, c.x,  b.z, c.x, c.y) * uSize * uSize;
    mat3 M = mat3(modelViewMatrix);
    mat3 V = M * S * transpose(M);

    // J: derivative of the perspective divide at the Gaussian's centre, in pixels
    vec2 f = vec2(projectionMatrix[0][0], projectionMatrix[1][1]) * uViewport * 0.5;
    float iz = -1.0 / cam.z;
    vec3 j0 = vec3(f.x * iz, 0.0, f.x * cam.x * iz * iz);
    vec3 j1 = vec3(0.0, f.y * iz, f.y * cam.y * iz * iz);
    float A = dot(j0, V * j0), B = dot(j0, V * j1), C = dot(j1, V * j1);

    // Optional morph into fixed-size dots, used to show a plain point cloud
    A = mix(A + 0.2, uPointPx * uPointPx, uPoint);
    B = mix(B, 0.0, uPoint);
    C = mix(C + 0.2, uPointPx * uPointPx, uPoint);

    float mid = 0.5 * (A + C), rad = length(vec2(0.5 * (A - C), B));
    float l1 = mid + rad, l2 = max(mid - rad, 0.02);
    vec2 e1 = abs(B) < 1e-5 ? (A >= C ? vec2(1.0, 0.0) : vec2(0.0, 1.0)) : normalize(vec2(B, l1 - A));
    vec2 e2 = vec2(-e1.y, e1.x);

    vR = position.xy * 3.2;
    vec2 px = vR.x * sqrt(l1) * e1 + vR.y * sqrt(l2) * e2;
    gl_Position = projectionMatrix * cam;
    gl_Position.xy += px / (uViewport * 0.5) * gl_Position.w;
}`;

const fragmentShader = /* glsl */ `
in vec2 vR;
in vec4 vColor;
uniform float uSoft, uHardR, uOpacity;
out vec4 outColor;
void main() {
    float r = length(vR);
    float soft = exp(-0.5 * r * r);
    float w = fwidth(r);
    float hard = 1.0 - smoothstep(uHardR - w, uHardR + w, r);
    float dome = 0.5 + 0.5 * sqrt(max(0.0, 1.0 - r * r / (uHardR * uHardR)));
    float alpha = vColor.a * uOpacity * mix(hard, soft, uSoft);
    if (alpha < 0.004) discard;
    outColor = vec4(vColor.rgb * mix(dome, 1.0, uSoft), alpha);
}`;

export class SplatMesh extends THREE.Mesh {
    /** @param g { count, center, cov (xx xy xz yy yz zz), color, opacity } */
    constructor(g) {
        const geometry = new THREE.InstancedBufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
        geometry.setIndex([0, 1, 2, 0, 2, 3]);
        const order = new THREE.InstancedBufferAttribute(new Uint32Array(g.count), 1);
        order.setUsage(THREE.DynamicDrawUsage);
        geometry.setAttribute('aIndex', order);
        geometry.instanceCount = g.count;

        const rows = Math.ceil(g.count * 4 / TEX_WIDTH);
        const data = new Float32Array(TEX_WIDTH * rows * 4);
        const texture = new THREE.DataTexture(data, TEX_WIDTH, rows, THREE.RGBAFormat, THREE.FloatType);

        super(geometry, new THREE.ShaderMaterial({
            glslVersion: THREE.GLSL3,
            vertexShader,
            fragmentShader,
            transparent: true,
            depthWrite: false,
            uniforms: {
                uData: { value: texture },
                uViewport: { value: new THREE.Vector2(1, 1) },
                uPoint: { value: 0 },    // 1 = fixed-size dots
                uPointPx: { value: 2 },
                uSoft: { value: 1 },     // 1 = Gaussian falloff, 0 = hard ellipse
                uHardR: { value: 1.5 },  // radius of the hard ellipse, in σ
                uSize: { value: 1 },     // multiplies every σ
                uOpacity: { value: 1 },
            },
        }));
        this.frustumCulled = false;
        this.g = g;
        this.texture = texture;
        this.visibleCount = g.count;
        this._keys = new Float32Array(g.count);
        this.upload();
    }

    get u() { return this.material.uniforms; }

    /** Copy `g` to the GPU. Call after changing it. */
    upload() {
        const { g } = this, d = this.texture.image.data;
        for (let i = 0; i < g.count; i++) {
            const o = i * 16, p = i * 3, c = i * 6;
            d[o] = g.center[p]; d[o + 1] = g.center[p + 1]; d[o + 2] = g.center[p + 2]; d[o + 3] = g.opacity[i];
            d[o + 4] = g.cov[c]; d[o + 5] = g.cov[c + 1]; d[o + 6] = g.cov[c + 2]; d[o + 7] = g.cov[c + 3];
            d[o + 8] = g.cov[c + 4]; d[o + 9] = g.cov[c + 5];
            d[o + 12] = g.color[p]; d[o + 13] = g.color[p + 1]; d[o + 14] = g.color[p + 2];
        }
        this.texture.needsUpdate = true;
    }

    /** Depth-sort for this camera. Must run before every render. */
    prepare(camera, width, height) {
        this.u.uViewport.value.set(width, height);
        this.updateMatrixWorld();
        camera.updateMatrixWorld();
        const m = new THREE.Matrix4().multiplyMatrices(camera.matrixWorldInverse, this.matrixWorld).elements;
        const n = this.visibleCount, { center } = this.g, keys = this._keys;
        let lo = Infinity, hi = -Infinity;
        for (let i = 0; i < n; i++) {
            const z = m[2] * center[i * 3] + m[6] * center[i * 3 + 1] + m[10] * center[i * 3 + 2];
            keys[i] = z;
            if (z < lo) lo = z;
            if (z > hi) hi = z;
        }
        // Counting sort, farthest (most negative z) first
        const buckets = 4096, scale = (buckets - 1) / Math.max(hi - lo, 1e-6);
        const start = new Uint32Array(buckets + 1);
        for (let i = 0; i < n; i++) start[((keys[i] - lo) * scale | 0) + 1]++;
        for (let b = 0; b < buckets; b++) start[b + 1] += start[b];
        const attr = this.geometry.attributes.aIndex;
        for (let i = 0; i < n; i++) attr.array[start[(keys[i] - lo) * scale | 0]++] = i;
        attr.needsUpdate = true;
        this.geometry.instanceCount = n;
    }
}
