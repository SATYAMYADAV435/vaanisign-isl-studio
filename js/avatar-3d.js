/**
 * Three.js 3D Indian Sign Language (ISL) Humanoid Avatar Engine.
 * Features:
 *   - 2-Bone Analytical Arm IK + shoulder follow-through
 *   - Per-joint 5-finger + 3-axis thumb kinematics
 *   - Euler YXZ Quaternion slerp wrist interpolation
 *   - Bell-enveloped dynamic sign motions
 *   - Picture-in-Picture Hand Zoom Lens + 3D Fingertip Motion Trails
 *   - NMM Facial Expressions + Lip-Sync / ISL Mouthing
 */
(function (global) {
  function initAvatarEngine(ASSETS) {
    const IS_FEMALE = new URLSearchParams(window.location.search).get("avatar") === "female";

    // Match the spoken voice to the avatar: webcam-sign.js speaks with the
    // browser default voice (usually male) regardless of the avatar, so
    // pick a female/male voice here and stamp it on every utterance.
    (function matchVoiceToAvatar() {
      if (!window.speechSynthesis) return;
      const FEMALE_HINTS = ["female", "zira", "samantha", "veera", "heera", "kalpana", "priya", "aria", "jenny", "karen", "moira", "tessa", "fiona", "serena", "catherine", "susan", "linda", "emma", "amy", "joanna", "salli", "kendra", "kimberly", "ivy", "neerja", "lekha"];
      const MALE_HINTS = ["male", "david", "ravi", "alex", "daniel", "fred", "george", "ryan", "guy", "christopher", "eric", "brian", "matthew", "justin", "joey", "hemant", "prabhat"];
      function pickVoice() {
        const voices = window.speechSynthesis.getVoices() || [];
        if (!voices.length) return null;
        const hints = IS_FEMALE ? FEMALE_HINTS : MALE_HINTS;
        const avoid = IS_FEMALE ? MALE_HINTS : FEMALE_HINTS;
        const en = voices.filter(v => /^en([-_]|$)/i.test(v.lang || ""));
        const pool = en.length ? en : voices;
        return pool.find(v => hints.some(h => v.name.toLowerCase().includes(h)))
            || pool.find(v => !avoid.some(h => v.name.toLowerCase().includes(h)))
            || null;
      }
      let chosen = pickVoice();
      if (window.speechSynthesis.addEventListener) {
        window.speechSynthesis.addEventListener("voiceschanged", () => { chosen = pickVoice(); });
      }
      const originalSpeak = window.speechSynthesis.speak.bind(window.speechSynthesis);
      window.speechSynthesis.speak = function (utter) {
        try {
          if (!chosen) chosen = pickVoice();
          if (chosen && !utter.voice) utter.voice = chosen;
          if (!utter.pitch || utter.pitch === 1) utter.pitch = IS_FEMALE ? 1.15 : 0.95;
        } catch (e) { /* fall back to default voice */ }
        return originalSpeak(utter);
      };
    })();
    const HANDSHAPES = ASSETS.handshapes;
    const EXPRESSIONS = ASSETS.expressions;
    const REST_POSE = ASSETS.restPose;
    const LEXICON = ASSETS.lexicon;
    const FINGERSPELLING = ASSETS.fingerspelling;

    let playbackSpeed = 1.0;
    let isPaused = false;
    let showPipLens = true;
    let showMotionTrails = true;
    let webcamMirrorTimeout = 0;
    let signQueue = [];
    let activeTimeline = [];
    let currentStep = null;
    let stepElapsed = 0;
    let lastTranslation = null;
    let targetPose = clonePose(REST_POSE);
    let currentExpr = Object.assign({}, EXPRESSIONS.NEUTRAL);
    let targetExpr = Object.assign({}, EXPRESSIONS.NEUTRAL);
    let blinkTimer = 0;
    let nextBlinkAt = 2.8;
    let idleTime = 0;

    function clonePose(p) {
      return {
        rPos: p.rPos.slice(),
        lPos: p.lPos.slice(),
        rRot: p.rRot.slice(),
        lRot: p.lRot.slice(),
        rHand: p.rHand || "REST",
        lHand: p.lHand || "REST",
        motion: p.motion || "hold",
        duration: p.duration || 0.75,
        expression: p.expression || "NEUTRAL",
      };
    }

    const host = document.getElementById("canvas-host");
    const variantBtn = document.createElement("button");
    variantBtn.textContent = IS_FEMALE ? "\u2642 Male avatar" : "\u2640 Female avatar";
    variantBtn.style.cssText = "position:absolute;left:16px;bottom:104px;z-index:20;background:rgba(15,23,42,.72);color:#e2e8f0;border:1px solid rgba(255,255,255,.18);border-radius:999px;padding:7px 13px;font-size:12px;font-weight:600;cursor:pointer;backdrop-filter:blur(12px)";
    variantBtn.onclick = () => {
      const url = new URL(window.location.href);
      if (IS_FEMALE) url.searchParams.delete("avatar"); else url.searchParams.set("avatar", "female");
      window.location.href = url.toString();
    };
    host.appendChild(variantBtn);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, host.clientWidth / Math.max(1, host.clientHeight), 0.1, 30);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(host.clientWidth, host.clientHeight);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.autoClear = false;
    host.appendChild(renderer.domElement);

    scene.add(new THREE.AmbientLight(0xdbeafe, 0.68));
    const keyLight = new THREE.DirectionalLight(0xfff7ed, 1.15);
    keyLight.position.set(1.6, 2.8, 2.6);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0x93c5fd, 0.52);
    fillLight.position.set(-2.2, 1.8, 1.5);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.45);
    rimLight.position.set(0.0, 2.2, -2.2);
    scene.add(rimLight);

    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(2.4, 48),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.85, metalness: 0.1 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);
    const grid = new THREE.GridHelper(4.0, 16, 0x334155, 0x1e293b);
    grid.position.y = 0.002;
    scene.add(grid);

    // Camera Orbit
    const camState = {
      theta: 0.0, phi: 1.46, radius: 1.25, target: new THREE.Vector3(0, 1.38, 0.08),
      goalTheta: 0.0, goalPhi: 1.46, goalRadius: 1.25, goalTarget: new THREE.Vector3(0, 1.38, 0.08),
      dragging: false, lastX: 0, lastY: 0,
    };

    function setCameraPreset(name, btnEl) {
      document.querySelectorAll(".cam-btn").forEach((b) => b.classList.remove("active"));
      if (btnEl) btnEl.classList.add("active");
      if (name === "front") {
        camState.goalTheta = 0.0; camState.goalPhi = 1.46; camState.goalRadius = 1.25; camState.goalTarget.set(0, 1.38, 0.08);
      } else if (name === "hands") {
        camState.goalTheta = 0.12; camState.goalPhi = 1.42; camState.goalRadius = 0.78; camState.goalTarget.set(0, 1.26, 0.26);
      } else if (name === "face") {
        camState.goalTheta = 0.0; camState.goalPhi = 1.48; camState.goalRadius = 0.62; camState.goalTarget.set(0, 1.58, 0.12);
      } else if (name === "angle") {
        camState.goalTheta = 0.55; camState.goalPhi = 1.40; camState.goalRadius = 1.32; camState.goalTarget.set(0, 1.38, 0.10);
      }
    }

    renderer.domElement.addEventListener("pointerdown", (e) => {
      camState.dragging = true;
      camState.lastX = e.clientX;
      camState.lastY = e.clientY;
    });
    window.addEventListener("pointerup", () => { camState.dragging = false; });
    window.addEventListener("pointermove", (e) => {
      if (!camState.dragging) return;
      const dx = e.clientX - camState.lastX;
      const dy = e.clientY - camState.lastY;
      camState.lastX = e.clientX;
      camState.lastY = e.clientY;
      camState.goalTheta -= dx * 0.008;
      camState.goalPhi = Math.max(0.65, Math.min(2.15, camState.goalPhi - dy * 0.007));
    });
    renderer.domElement.addEventListener("wheel", (e) => {
      e.preventDefault();
      camState.goalRadius = Math.max(0.45, Math.min(2.8, camState.goalRadius + e.deltaY * 0.0012));
    }, { passive: false });

    // Materials & Avatar — visual upgrade: same rig/poses, richer surfaces.
    const matSkin = new THREE.MeshPhysicalMaterial({ color: 0xdda075, roughness: 0.48, metalness: 0.0, clearcoat: 0.16, clearcoatRoughness: 0.72 });
    const matSkinShade = new THREE.MeshPhysicalMaterial({ color: 0xc98a5f, roughness: 0.54, metalness: 0.0, clearcoat: 0.10, clearcoatRoughness: 0.8 });
    const matNail = new THREE.MeshStandardMaterial({ color: 0xf6d9c8, roughness: 0.28, metalness: 0.04 });
    const matShirt = new THREE.MeshStandardMaterial({ color: IS_FEMALE ? 0x0e7a6d : 0x2456a6, roughness: 0.64, metalness: 0.04 });
    const matShirtDark = new THREE.MeshStandardMaterial({ color: IS_FEMALE ? 0x0a5c52 : 0x163a5e, roughness: 0.7, metalness: 0.03 });
    const matTee = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.78 });
    const matAccent = new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.42, metalness: 0.08 });
    const matCollar = new THREE.MeshStandardMaterial({ color: 0xe8eef6, roughness: 0.58 });
    const matPants = new THREE.MeshStandardMaterial({ color: 0x232f45, roughness: 0.82 });
    const matShoe = new THREE.MeshStandardMaterial({ color: 0xe8edf5, roughness: 0.52 });
    const matSole = new THREE.MeshStandardMaterial({ color: 0x0ea5e9, roughness: 0.5 });
    const matHair = new THREE.MeshPhysicalMaterial({ color: 0x211713, roughness: 0.46, clearcoat: 0.32, clearcoatRoughness: 0.55 });
    const matEyeWhite = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.16 });
    const matIris = new THREE.MeshStandardMaterial({ color: 0x3a2313, roughness: 0.14 });
    const matPupil = new THREE.MeshBasicMaterial({ color: 0x090604 });
    const matHighlight = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const matCheek = new THREE.MeshStandardMaterial({ color: 0xe58e72, roughness: 0.7, transparent: true, opacity: IS_FEMALE ? 0.30 : 0.16 });
    const matLip = new THREE.MeshPhysicalMaterial({ color: IS_FEMALE ? 0xc24b63 : 0xb45a50, roughness: 0.34, clearcoat: 0.28, clearcoatRoughness: 0.5 });
    const matMouthInner = new THREE.MeshStandardMaterial({ color: 0x421417, roughness: 0.9 });
    const matGold = new THREE.MeshStandardMaterial({ color: 0xf5c542, roughness: 0.25, metalness: 0.75 });
    const matTeeth = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.24 });

    function ellipsoid(radius, sx, sy, sz, mat) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(radius, 36, 28), mat);
      m.scale.set(sx, sy, sz);
      m.castShadow = true;
      return m;
    }
    function capsule(radius, length, mat) {
      const m = new THREE.Mesh(new THREE.CapsuleGeometry(radius, Math.max(0.004, length), 8, 20), mat);
      m.castShadow = true;
      return m;
    }

    const avatarRoot = new THREE.Group();
    scene.add(avatarRoot);

    const pelvis = new THREE.Group();
    pelvis.position.set(0, 0.90, 0);
    avatarRoot.add(pelvis);

    [-1, 1].forEach((side) => {
      const thigh = capsule(0.082, 0.29, matPants);
      thigh.position.set(side * 0.10, -0.22, 0);
      pelvis.add(thigh);
      const shin = capsule(0.060, 0.31, matPants);
      shin.position.set(side * 0.10, -0.66, 0);
      pelvis.add(shin);
      const cuff = new THREE.Mesh(new THREE.TorusGeometry(0.058, 0.011, 10, 28), matShirtDark);
      cuff.rotation.x = Math.PI / 2;
      cuff.position.set(side * 0.10, -0.825, 0);
      pelvis.add(cuff);
      const shoe = ellipsoid(0.075, 0.72, 0.38, 1.42, matShoe);
      shoe.position.set(side * 0.10, -0.868, 0.045);
      pelvis.add(shoe);
      const sole = ellipsoid(0.077, 0.76, 0.16, 1.48, matSole);
      sole.position.set(side * 0.10, -0.892, 0.048);
      pelvis.add(sole);
      const shoeStripe = ellipsoid(0.055, 0.82, 0.30, 0.55, matAccent);
      shoeStripe.position.set(side * 0.10, -0.852, 0.112);
      pelvis.add(shoeStripe);
    });
    const hipMesh = ellipsoid(0.145, 1.18, 0.74, 0.84, matPants);
    pelvis.add(hipMesh);

    const torsoGroup = new THREE.Group();
    pelvis.add(torsoGroup);

    const torsoMesh = capsule(IS_FEMALE ? 0.156 : 0.168, 0.24, matShirt);
    torsoMesh.position.y = 0.27;
    torsoMesh.scale.set(IS_FEMALE ? 1.04 : 1.10, 1.0, 0.74);
    torsoGroup.add(torsoMesh);

    const shoulderBar = capsule(0.072, 0.30, matShirt);
    shoulderBar.rotation.z = Math.PI / 2;
    shoulderBar.position.set(0, 0.48, 0.0);
    shoulderBar.scale.set(1.0, 1.0, 0.88);
    torsoGroup.add(shoulderBar);


    const neckGroup = new THREE.Group();
    neckGroup.position.set(0, 0.51, 0.01);
    torsoGroup.add(neckGroup);

    const neckMesh = capsule(0.050, 0.055, matSkin);
    neckMesh.position.y = 0.05;
    neckGroup.add(neckMesh);

    const headGroup = new THREE.Group();
    headGroup.position.set(0, 0.17, 0.01);
    neckGroup.add(headGroup);

    const cranium = ellipsoid(0.112, 0.88, 1.06, 0.96, matSkin);
    headGroup.add(cranium);

    const jaw = ellipsoid(0.082, IS_FEMALE ? 0.78 : 0.86, 0.86, 0.90, matSkin);
    jaw.position.set(0, -0.042, 0.025);
    headGroup.add(jaw);


    const noseBridge = capsule(0.0075, 0.020, matSkinShade);
    noseBridge.position.set(0, 0.006, 0.104);
    noseBridge.rotation.x = 0.28;
    headGroup.add(noseBridge);
    const noseTip = ellipsoid(0.0135, 1.05, 0.78, 0.82, matSkinShade);
    noseTip.position.set(0, -0.014, 0.108);
    headGroup.add(noseTip);

    [-1, 1].forEach((s) => {
      const ear = ellipsoid(0.025, 0.42, 1.0, 0.72, matSkinShade);
      ear.position.set(s * 0.098, -0.005, 0.0);
      headGroup.add(ear);
      const cheek = ellipsoid(0.030, 1.05, 0.72, 0.42, matCheek);
      cheek.position.set(s * 0.056, -0.034, 0.082);
      cheek.castShadow = false;
      headGroup.add(cheek);
    });

    const hairBack = ellipsoid(0.114, 0.90, 1.0, 0.86, matHair);
    hairBack.position.set(0, 0.020, -0.046);
    headGroup.add(hairBack);

    const hairTop = new THREE.Mesh(new THREE.SphereGeometry(0.118, 36, 24, 0, Math.PI * 2, 0, Math.PI * 0.60), matHair);
    hairTop.scale.set(0.91, 1.08, 1.0);
    hairTop.position.set(0, 0.014, -0.008);
    hairTop.rotation.x = -0.34;
    hairTop.castShadow = true;
    headGroup.add(hairTop);

    // Swept fringe + side panels so the hair reads as a hairstyle, not a cap.
    const fringe = ellipsoid(0.080, 1.05, 0.38, 0.58, matHair);
    fringe.position.set(0.012, 0.100, 0.060);
    fringe.rotation.set(-0.28, 0, -0.10);
    headGroup.add(fringe);
    [-1, 1].forEach((s) => {
      const sidePanel = ellipsoid(0.055, 0.44, 1.02, 0.88, matHair);
      sidePanel.position.set(s * 0.092, 0.036, -0.030);
      headGroup.add(sidePanel);
    });

    if (IS_FEMALE) {
      const longHairBack = ellipsoid(0.132, 0.94, 1.95, 0.62, matHair);
      longHairBack.position.set(0, -0.17, -0.078);
      headGroup.add(longHairBack);
      [-1, 1].forEach((sd) => {
        const lock = capsule(0.027, 0.24, matHair);
        lock.position.set(sd * 0.098, -0.15, 0.012);
        lock.rotation.z = sd * 0.06;
        headGroup.add(lock);
        const earring = ellipsoid(0.008, 1, 1.25, 1, matGold);
        earring.position.set(sd * 0.100, -0.048, 0.004);
        earring.castShadow = false;
        headGroup.add(earring);
      });
    }

    const faceRig = { leftEyelid: null, rightEyelid: null, leftBrow: null, rightBrow: null, upperLip: null, lowerLip: null, mouthCavity: null };
    [-1, 1].forEach((s) => {
      const eyeX = s * 0.037, eyeY = 0.015, eyeZ = 0.088;
      const sclera = ellipsoid(0.0165, 1.08, 0.88, 0.72, matEyeWhite);
      sclera.position.set(eyeX, eyeY, eyeZ);
      sclera.castShadow = false;
      headGroup.add(sclera);

      const iris = ellipsoid(0.0092, 1.0, 1.08, 0.55, matIris);
      iris.position.set(eyeX, eyeY, eyeZ + 0.0095);
      iris.castShadow = false;
      headGroup.add(iris);

      const pupil = ellipsoid(0.0044, 1.0, 1.1, 0.5, matPupil);
      pupil.position.set(eyeX, eyeY, eyeZ + 0.0145);
      pupil.castShadow = false;
      headGroup.add(pupil);

      const highlight = new THREE.Mesh(new THREE.SphereGeometry(0.0024, 10, 10), matHighlight);
      highlight.position.set(eyeX + 0.0035, eyeY + 0.004, eyeZ + 0.017);
      headGroup.add(highlight);

      if (IS_FEMALE) {
        const lash = new THREE.Mesh(new THREE.TorusGeometry(0.0165, 0.0021, 6, 20, Math.PI), matHair);
        lash.position.set(eyeX, eyeY + 0.001, eyeZ + 0.011);
        headGroup.add(lash);
      }
      const lid = new THREE.Mesh(new THREE.SphereGeometry(0.018, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.55), matSkinShade);
      lid.position.set(eyeX, eyeY + 0.002, eyeZ);
      lid.rotation.x = -Math.PI * 0.42;
      headGroup.add(lid);
      if (s < 0) faceRig.rightEyelid = lid; else faceRig.leftEyelid = lid;

      // Geometry pre-rotated horizontal: expression rig overwrites rotation.z.
      const browGeo = new THREE.CapsuleGeometry(IS_FEMALE ? 0.0036 : 0.0046, 0.026, 6, 14);
      browGeo.rotateZ(Math.PI / 2);
      const brow = new THREE.Mesh(browGeo, matHair);
      brow.scale.set(1.0, 0.82, 0.72);
      brow.position.set(eyeX, eyeY + 0.028, eyeZ + 0.012);
      headGroup.add(brow);
      if (s < 0) faceRig.rightBrow = brow; else faceRig.leftBrow = brow;
    });

    const mouthGroup = new THREE.Group();
    mouthGroup.position.set(0, -0.052, 0.095);
    headGroup.add(mouthGroup);

    faceRig.mouthCavity = ellipsoid(0.019, 1.0, 0.32, 0.42, matMouthInner);
    faceRig.mouthCavity.position.z = -0.002;
    faceRig.mouthCavity.castShadow = false;
    mouthGroup.add(faceRig.mouthCavity);


    faceRig.upperLip = ellipsoid(0.020, 1.0, 0.30, 0.46, matLip);
    faceRig.upperLip.position.set(0, 0.0035, 0.003);
    faceRig.upperLip.castShadow = false;
    mouthGroup.add(faceRig.upperLip);

    faceRig.lowerLip = ellipsoid(0.0175, 1.0, 0.34, 0.48, matLip);
    faceRig.lowerLip.position.set(0, -0.0035, 0.002);
    faceRig.lowerLip.castShadow = false;
    mouthGroup.add(faceRig.lowerLip);

    const UPPER_ARM_LEN = 0.285;
    const FOREARM_LEN = 0.265;

    function createArticulatedHand(side) {
      const root = new THREE.Group();
      root.rotation.order = "YXZ";

      const palm = ellipsoid(0.066, 0.56, 0.64, 0.20, matSkin);
      palm.position.set(0, 0.044, 0);
      root.add(palm);

      const palmBack = ellipsoid(0.058, 0.56, 0.62, 0.20, matSkinShade);
      palmBack.position.set(0, 0.046, -0.006);
      root.add(palmBack);

      const knuckleGeo = new THREE.CapsuleGeometry(0.0105, 0.048, 6, 16);
      knuckleGeo.rotateZ(Math.PI / 2);
      const knuckleBar = new THREE.Mesh(knuckleGeo, matSkin);
      knuckleBar.position.set(0, 0.084, 0);
      knuckleBar.castShadow = true;
      root.add(knuckleBar);

      const wristBridge = capsule(0.026, 0.012, matSkin);
      wristBridge.scale.set(1.08, 1.0, 0.58);
      wristBridge.position.set(0, 0.006, 0);
      root.add(wristBridge);

      const palmPad = ellipsoid(0.021, 0.92, 1.38, 0.62, matSkinShade);
      palmPad.position.set(side * 0.021, 0.032, 0.008);
      root.add(palmPad);

      const thumbBase = new THREE.Group();
      thumbBase.position.set(side * 0.035, 0.024, 0.009);
      root.add(thumbBase);

      const thumbOpp = new THREE.Group();
      thumbBase.add(thumbOpp);

      const tSeg1Len = 0.031, tSeg2Len = 0.025;
      thumbOpp.add(ellipsoid(0.0105, 1, 1, 1, matSkinShade));
      const tMesh1 = capsule(0.0098, tSeg1Len * 0.62, matSkin);
      tMesh1.position.y = tSeg1Len * 0.5;
      thumbOpp.add(tMesh1);

      const thumbDistal = new THREE.Group();
      thumbDistal.position.y = tSeg1Len;
      thumbOpp.add(thumbDistal);
      thumbDistal.add(ellipsoid(0.0088, 1, 1, 1, matSkinShade));
      const tMesh2 = capsule(0.0080, tSeg2Len * 0.60, matSkin);
      tMesh2.position.y = tSeg2Len * 0.5;
      thumbDistal.add(tMesh2);
      const tNail = ellipsoid(0.0062, 0.78, 1.05, 0.34, matNail);
      tNail.position.set(0, tSeg2Len * 0.74, -0.0062);
      tNail.castShadow = false;
      thumbDistal.add(tNail);

      const fingers = [];
      const fingerSpecs = [
        { name: "index",  x: side * 0.026,  len: [0.035, 0.024, 0.018], r: 0.0083 },
        { name: "middle", x: side * 0.009,  len: [0.039, 0.026, 0.019], r: 0.0086 },
        { name: "ring",   x: side * -0.009, len: [0.036, 0.024, 0.018], r: 0.0081 },
        { name: "pinky",  x: side * -0.027, len: [0.028, 0.019, 0.015], r: 0.0070 },
      ];

      fingerSpecs.forEach((spec, idx) => {
        const mcp = new THREE.Group();
        mcp.position.set(spec.x, 0.086, 0);
        root.add(mcp);
        mcp.add(ellipsoid(spec.r * 1.04, 1, 1, 1, matSkinShade));
        const m1 = capsule(spec.r * 0.97, spec.len[0] * 0.62, matSkin);
        m1.position.y = spec.len[0] * 0.5;
        mcp.add(m1);

        const pip = new THREE.Group();
        pip.position.y = spec.len[0];
        mcp.add(pip);
        pip.add(ellipsoid(spec.r * 0.90, 1, 1, 1, matSkinShade));
        const m2 = capsule(spec.r * 0.88, spec.len[1] * 0.60, matSkin);
        m2.position.y = spec.len[1] * 0.5;
        pip.add(m2);

        const dip = new THREE.Group();
        dip.position.y = spec.len[1];
        pip.add(dip);
        dip.add(ellipsoid(spec.r * 0.80, 1, 1, 1, matSkinShade));
        const m3 = capsule(spec.r * 0.76, spec.len[2] * 0.58, matSkin);
        m3.position.y = spec.len[2] * 0.5;
        dip.add(m3);

        const nail = ellipsoid(spec.r * 0.72, 0.82, 1.25, 0.34, matNail);
        nail.position.set(0, spec.len[2] * 0.70, -spec.r * 0.72);
        nail.castShadow = false;
        dip.add(nail);
        fingers.push({ idx, mcp, pip, dip });
      });

      return {
        root, thumbBase, thumbOpp, thumbDistal, fingers,
        thumbState: [0.30, 0.35, 0.22],
        fingerState: [[0.18, 0.28, 0.16], [0.24, 0.34, 0.20], [0.30, 0.40, 0.24], [0.36, 0.46, 0.28]],
        spread: 0.08,
      };
    }

    function createArmUnit(side) {
      const shoulderJoint = ellipsoid(0.060, 1.0, 1.08, 1.0, matShirt);
      avatarRoot.add(shoulderJoint);

      const upperArmGroup = new THREE.Group();
      const sleeveMesh = capsule(0.051, UPPER_ARM_LEN * 0.36, matShirt);
      sleeveMesh.position.y = UPPER_ARM_LEN * 0.27;
      upperArmGroup.add(sleeveMesh);
      const sleeveCuff = new THREE.Mesh(new THREE.TorusGeometry(0.047, 0.010, 10, 28), matShirtDark);
      sleeveCuff.rotation.x = Math.PI / 2;
      sleeveCuff.position.y = UPPER_ARM_LEN * 0.545;
      upperArmGroup.add(sleeveCuff);
      const armSkinMesh = capsule(0.038, UPPER_ARM_LEN * 0.34, matSkin);
      armSkinMesh.position.y = UPPER_ARM_LEN * 0.76;
      upperArmGroup.add(armSkinMesh);
      avatarRoot.add(upperArmGroup);

      const elbowJoint = ellipsoid(0.035, 1, 1, 1, matSkin);
      avatarRoot.add(elbowJoint);

      const forearmGroup = new THREE.Group();
      const forearmMesh = capsule(0.033, FOREARM_LEN * 0.72, matSkin);
      forearmMesh.position.y = FOREARM_LEN * 0.5;
      forearmMesh.scale.set(1.0, 1.0, 0.92);
      forearmGroup.add(forearmMesh);
      const forearmBulge = ellipsoid(0.040, 0.92, 1.65, 0.88, matSkin);
      forearmBulge.position.y = FOREARM_LEN * 0.30;
      forearmGroup.add(forearmBulge);
      avatarRoot.add(forearmGroup);

      const wristJoint = ellipsoid(0.026, 1.05, 0.92, 0.82, matSkin);
      avatarRoot.add(wristJoint);

      const handRig = createArticulatedHand(side);
      avatarRoot.add(handRig.root);
      return { side, shoulderJoint, upperArmGroup, elbowJoint, forearmGroup, wristJoint, handRig };
    }

    const rightArm = createArmUnit(-1);
    const leftArm = createArmUnit(1);

    const _tmpDir = new THREE.Vector3();
    const _tmpUp = new THREE.Vector3(0, 1, 0);
    function alignLimb(group, a, b) {
      group.position.copy(a);
      _tmpDir.subVectors(b, a);
      const len = _tmpDir.length();
      if (len > 1e-5) {
        _tmpDir.divideScalar(len);
        group.quaternion.setFromUnitVectors(_tmpUp, _tmpDir);
      }
    }

    const _vST = new THREE.Vector3(), _vPole = new THREE.Vector3(), _vPerp = new THREE.Vector3();
    function solveArmIK(armUnit, shoulderPos, wristTarget) {
      const L1 = UPPER_ARM_LEN, L2 = FOREARM_LEN;
      _vST.subVectors(wristTarget, shoulderPos);
      let d = Math.max(0.09, Math.min(L1 + L2 - 0.008, _vST.length()));
      const dir = _vST.clone().normalize();
      _vPole.set(armUnit.side * 0.42, -0.45, -0.22).normalize();
      _vPerp.copy(_vPole).addScaledVector(dir, -_vPole.dot(dir));
      if (_vPerp.lengthSq() < 1e-4) _vPerp.set(armUnit.side, -1, 0);
      _vPerp.normalize();

      const cosA = Math.max(-1, Math.min(1, (L1 * L1 + d * d - L2 * L2) / (2 * L1 * d)));
      const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
      const elbowPos = shoulderPos.clone().addScaledVector(dir, L1 * cosA).addScaledVector(_vPerp, L1 * sinA);
      const clampedWrist = shoulderPos.clone().addScaledVector(dir, d);

      armUnit.shoulderJoint.position.copy(shoulderPos);
      armUnit.elbowJoint.position.copy(elbowPos);
      armUnit.wristJoint.position.copy(clampedWrist);
      alignLimb(armUnit.upperArmGroup, shoulderPos, elbowPos);
      alignLimb(armUnit.forearmGroup, elbowPos, clampedWrist);
      armUnit.handRig.root.position.copy(clampedWrist);
    }

    function applyHandPose(handRig, side, shapeName, dtLerp) {
      const shape = HANDSHAPES[shapeName] || HANDSHAPES.REST;
      for (let i = 0; i < 3; i++) handRig.thumbState[i] += (shape.thumb[i] - handRig.thumbState[i]) * dtLerp;
      for (let f = 0; f < 4; f++) {
        for (let j = 0; j < 3; j++) handRig.fingerState[f][j] += (shape.fingers[f][j] - handRig.fingerState[f][j]) * dtLerp;
      }
      handRig.spread += ((shape.spread || 0) - handRig.spread) * dtLerp;

      const [abduct, opp, bend] = handRig.thumbState;
      handRig.thumbBase.rotation.x = opp * 0.72;
      handRig.thumbBase.rotation.z = -side * (0.14 + abduct * 0.68 - opp * 0.34);
      handRig.thumbOpp.rotation.z = side * (bend * 0.52 + opp * 0.24);
      handRig.thumbDistal.rotation.z = side * bend * 0.88;

      const spreadOffsets = [1.0, 0.28, -0.35, -1.05];
      handRig.fingers.forEach((f, idx) => {
        const [mcpC, pipC, dipC] = handRig.fingerState[idx];
        f.mcp.rotation.x = mcpC * 1.53;
        f.pip.rotation.x = pipC * 1.78;
        f.dip.rotation.x = dipC * 1.26;
        f.mcp.rotation.z = side * handRig.spread * spreadOffsets[idx] * (1.0 - mcpC * 0.65);
      });
    }

    function applyExpressionRig(expr, tNow, mouthing) {
      const bRaise = expr.browRaise || 0, bFurrow = expr.browFurrow || 0;
      const smile = expr.smile || 0, frown = expr.frown || 0;
      const open = Math.min(0.85, (expr.mouthOpen || 0) + (mouthing ? mouthing.open : 0));
      const widthMod = mouthing ? mouthing.width : 0;

      const browY = 0.043 + bRaise * 0.011 - bFurrow * 0.008;
      faceRig.leftBrow.position.y = browY;
      faceRig.rightBrow.position.y = browY;
      faceRig.leftBrow.rotation.z = -bFurrow * 0.24 + bRaise * 0.10;
      faceRig.rightBrow.rotation.z = bFurrow * 0.24 - bRaise * 0.10;

      const mouthW = Math.max(0.70, 1.0 + smile * 0.24 - open * 0.14 + widthMod);
      faceRig.upperLip.scale.x = mouthW;
      faceRig.lowerLip.scale.x = mouthW;
      faceRig.upperLip.position.y = 0.0035 + open * 0.0065 + smile * 0.002 - frown * 0.002;
      faceRig.lowerLip.position.y = -0.0035 - open * 0.0085 - smile * 0.002 + frown * 0.002;
      faceRig.mouthCavity.scale.y = 0.10 + open * 0.55;
      faceRig.mouthCavity.scale.x = mouthW * 0.85;

      blinkTimer += 0.016;
      let blinkAmt = 0;
      if (blinkTimer > nextBlinkAt) {
        const p = (blinkTimer - nextBlinkAt) / 0.15;
        if (p < 1.0) blinkAmt = Math.sin(p * Math.PI);
        else { blinkTimer = 0; nextBlinkAt = 2.6 + Math.random() * 3.0; }
      }
      const lidClose = -Math.PI * 0.42 + blinkAmt * 0.85 + bFurrow * 0.10;
      faceRig.leftEyelid.rotation.x = lidClose;
      faceRig.rightEyelid.rotation.x = lidClose;

      const nodWave = (expr.headNod || 0) * Math.sin(tNow * 6.0) * 0.14;
      const shakeWave = (expr.headShake || 0) * Math.sin(tNow * 7.5) * 0.22;
      headGroup.rotation.x = 0.03 + nodWave + (expr.headTilt || 0) * 0.18;
      headGroup.rotation.y = shakeWave;
      headGroup.rotation.z = (expr.headTilt || 0) * 0.16;
    }

    function applyDynamicMotion(motion, phase, rPos, lPos, rRot, lRot) {
      const env = Math.pow(Math.sin(Math.min(1.0, Math.max(0.0, phase)) * Math.PI), 0.55);
      const s2 = Math.sin(phase * Math.PI * 4) * env;
      const c2 = (Math.cos(phase * Math.PI * 4) - 1.0) * 0.5 * env;
      const tap = Math.abs(Math.sin(phase * Math.PI * 4)) * env;
      const ease = phase < 0.5 ? 2 * phase * phase : 1 - Math.pow(-2 * phase + 2, 2) / 2;

      switch (motion) {
        case "wave_r": rRot[2] += s2 * 0.38; rPos[0] += s2 * 0.032; break;
        case "bow_slight": torsoGroup.rotation.x = Math.sin(phase * Math.PI) * 0.09; break;
        case "outward_chin": rPos[2] += ease * 0.13; rPos[1] -= ease * 0.06; break;
        case "circle_chest_r":
        case "circle_r": rPos[0] += s2 * 0.042; rPos[1] += c2 * 0.065; break;
        case "circle_both": rPos[0] += s2 * 0.045; rPos[1] += c2 * 0.065; lPos[0] -= s2 * 0.045; lPos[1] += c2 * 0.065; break;
        case "nod_wrist_r": rRot[0] += tap * 0.48; break;
        case "shake_r": rRot[1] += s2 * 0.40; rPos[0] += s2 * 0.035; break;
        case "shake_both": rRot[2] += s2 * 0.34; lRot[2] -= s2 * 0.34; break;
        case "tap_chest_r": case "tap_chin_r": case "tap_mouth_r": case "tap_forehead_r": case "tap_ear_r":
          rPos[2] -= tap * 0.036; break;
        case "tap_hands": case "clap_twice":
          rPos[0] += tap * 0.026; lPos[0] -= tap * 0.026; break;
        case "tap_wrist": rPos[1] -= tap * 0.032; break;
        case "forward_r": case "pull_out_r": rPos[2] += ease * 0.10; break;
        case "forward_both": rPos[2] += ease * 0.10; lPos[2] += ease * 0.10; break;
        case "pull_in_both": rPos[2] -= ease * 0.09; lPos[2] -= ease * 0.09; break;
        case "pull_out_both": rPos[2] += ease * 0.09; lPos[2] += ease * 0.09; break;
        case "sweep_out_r": rPos[0] -= ease * 0.12; break;
        case "sweep_out_both": rPos[0] -= ease * 0.10; lPos[0] += ease * 0.10; break;
        case "sweep_in": rPos[0] += ease * 0.10; lPos[0] -= ease * 0.10; break;
        case "brush_up_both": rPos[1] += tap * 0.06; lPos[1] += tap * 0.06; break;
        case "drop_both": rPos[1] -= ease * 0.11; lPos[1] -= ease * 0.11; break;
        case "lift_r": rPos[1] += ease * 0.09; break;
        case "lift_both": rPos[1] += ease * 0.08; lPos[1] += ease * 0.08; break;
        case "meet_center": rPos[0] += Math.sin(phase * Math.PI) * 0.028; lPos[0] -= Math.sin(phase * Math.PI) * 0.028; break;
        case "flick_temple_r": rPos[1] += ease * 0.05; rPos[2] += ease * 0.05; break;
        case "pat_down_r": rPos[1] -= tap * 0.04; break;
        case "pat_down_both": rPos[1] -= tap * 0.04; lPos[1] -= tap * 0.04; break;
        case "wiggle_both": rRot[0] += s2 * 0.18; lRot[0] -= s2 * 0.18; break;
        default: break;
      }
    }

    function renderGlossStrip(timeline, activeIdx) {
      const strip = document.getElementById("gloss-strip");
      if (!timeline || timeline.length === 0) {
        strip.innerHTML = "";
        return;
      }
      strip.innerHTML = timeline.map((item, i) => {
        const cls = ["gloss-pill", item.type === "fingerspell" ? "fs" : "", i === activeIdx ? "active" : ""].join(" ");
        const label = item.type === "fingerspell" && item.char ? `${item.char}` : item.gloss;
        return `<span class="${cls}" title="${item.type}">${label}</span>`;
      }).join("");
    }

    function enqueueTranslation(translation) {
      if (!translation || !translation.timeline) return;
      lastTranslation = translation;
      document.getElementById("transcript-box").textContent = translation.english || "";
      renderGlossStrip(translation.timeline, -1);
      if (translation.timeline.length === 0) return;

      activeTimeline = translation.timeline;
      signQueue = translation.timeline.map((item, idx) => ({ item, idx }));
      currentStep = null;
      stepElapsed = 0;
      isPaused = false;
      document.getElementById("btn-pause").textContent = "Pause";
    }

    function startNextStep() {
      if (signQueue.length === 0) {
        currentStep = null;
        targetPose = clonePose(REST_POSE);
        targetExpr = Object.assign({}, EXPRESSIONS.NEUTRAL);
        document.getElementById("sign-now").textContent = "READY";
        document.getElementById("expr-badge").textContent = "NEUTRAL";
        document.getElementById("status-dot").className = "dot";
        document.getElementById("status-text").textContent = "Ready";
        document.getElementById("queue-count").textContent = "0 queued";
        renderGlossStrip(activeTimeline, -1);
        return;
      }

      currentStep = signQueue.shift();
      stepElapsed = 0;
      const item = currentStep.item;
      const poseSrc = LEXICON[item.poseKey] || FINGERSPELLING[item.poseKey] || REST_POSE;
      targetPose = clonePose(poseSrc);
      targetPose.duration = item.duration || poseSrc.duration || 0.75;

      const exprName = item.expression || poseSrc.expression || "NEUTRAL";
      targetExpr = Object.assign({}, EXPRESSIONS[exprName] || EXPRESSIONS.NEUTRAL);

      document.getElementById("sign-now").textContent = item.label;
      document.getElementById("expr-badge").textContent = exprName;
      document.getElementById("status-dot").className = "dot signing";
      document.getElementById("status-text").textContent = "Signing";
      document.getElementById("queue-count").textContent = `${signQueue.length} queued`;
      renderGlossStrip(activeTimeline, currentStep.idx);
    }


    // --- Realistic Ara 3D Gen model (CC0 MakeHuman) retargeted onto the same
    // sign data. Only this file changes: the GLB loader is fetched at runtime
    // and the model files live in assets/. If loading fails, the procedural
    // avatar above stays visible as a fallback.
    let realistic = null;
    const _rq = new THREE.Quaternion(), _rq2 = new THREE.Quaternion();
    const _rv = new THREE.Vector3(), _rv2 = new THREE.Vector3(), _rv3 = new THREE.Vector3();

    function aimBoneAt(bone, childBone, targetWorld) {
      bone.updateWorldMatrix(true, false);
      childBone.updateWorldMatrix(true, false);
      const bonePos = new THREE.Vector3().setFromMatrixPosition(bone.matrixWorld);
      const childPos = new THREE.Vector3().setFromMatrixPosition(childBone.matrixWorld);
      const curDir = childPos.sub(bonePos).normalize();
      const wantDir = targetWorld.clone().sub(bonePos).normalize();
      _rq.setFromUnitVectors(curDir, wantDir);
      bone.getWorldQuaternion(_rq2);
      _rq.multiply(_rq2);
      bone.parent.getWorldQuaternion(_rq2);
      bone.quaternion.copy(_rq2.invert().multiply(_rq));
      bone.updateWorldMatrix(false, true);
    }

    function setupRealistic(model) {
      const bones = {}, rest = {}, morphMeshes = [];
      model.traverse((o) => {
        if (o.isBone) { bones[o.name] = o; rest[o.name] = o.quaternion.clone(); }
        if (o.isMesh) {
          o.castShadow = true;
          o.frustumCulled = false;
          if (o.morphTargetDictionary) morphMeshes.push(o);
        }
      });
      const sides = {};
      [["Right", -1], ["Left", 1]].forEach(([label, side]) => {
        const arm = bones[label + "Arm"], fore = bones[label + "ForeArm"], hand = bones[label + "Hand"];
        model.updateMatrixWorld(true);
        const wp = (b) => new THREE.Vector3().setFromMatrixPosition(b.matrixWorld);
        sides[label] = {
          side, arm, fore, hand,
          l1: wp(arm).distanceTo(wp(fore)),
          l2: wp(fore).distanceTo(wp(hand)),
          fingers: ["Index", "Middle", "Ring", "Pinky"].map((f) =>
            [1, 2, 3].map((i) => bones[label + "Hand" + f + i])),
          thumb: [1, 2, 3].map((i) => bones[label + "HandThumb" + i]),
        };
      });
      scene.add(model);
      avatarRoot.visible = false;
      // GLB textures are sRGB; switch the renderer to a filmic pipeline so
      // skin and clothing are not blown out by the procedural-avatar lights.
      renderer.outputEncoding = THREE.sRGBEncoding;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 0.92;
      keyLight.intensity = 0.85;
      fillLight.intensity = 0.35;
      rimLight.intensity = 0.35;
      realistic = { model, bones, rest, morphMeshes, sides };
    }

    (async () => {
      try {
        if (!THREE.GLTFLoader) {
          await new Promise((resolve, reject) => {
            const tag = document.createElement("script");
            tag.src = "https://cdn.jsdelivr.net/npm/three@0.147.0/examples/js/loaders/GLTFLoader.js";
            tag.onload = resolve; tag.onerror = reject;
            document.head.appendChild(tag);
          });
        }
        const url = IS_FEMALE ? "assets/avatar-female.glb" : "assets/avatar-male.glb";
        const gltf = await new THREE.GLTFLoader().loadAsync(url);
        setupRealistic(gltf.scene);
      } catch (err) {
        console.warn("Realistic avatar unavailable, keeping procedural avatar.", err);
      }
    })();

    function setMorph(name, value) {
      for (const mesh of realistic.morphMeshes) {
        const idx = mesh.morphTargetDictionary[name];
        if (idx !== undefined) mesh.morphTargetInfluences[idx] = value;
      }
    }

    function poseRealisticArm(unit, wristTarget, handQuat, handRig) {
      const { side, arm, fore, hand, l1, l2 } = unit;
      arm.quaternion.copy(realistic.rest[arm.name]);
      fore.quaternion.copy(realistic.rest[fore.name]);
      hand.quaternion.copy(realistic.rest[hand.name]);
      realistic.model.updateMatrixWorld(true);
      const shoulderPos = new THREE.Vector3().setFromMatrixPosition(arm.matrixWorld);

      // Same two-bone IK pole logic as the procedural arm.
      _rv.subVectors(wristTarget, shoulderPos);
      const d = Math.max(0.09, Math.min(l1 + l2 - 0.008, _rv.length()));
      const dir = _rv.clone().normalize();
      _rv2.set(side * 0.42, -0.45, -0.22).normalize();
      _rv3.copy(_rv2).addScaledVector(dir, -_rv2.dot(dir));
      if (_rv3.lengthSq() < 1e-4) _rv3.set(side, -1, 0);
      _rv3.normalize();
      const cosA = Math.max(-1, Math.min(1, (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d)));
      const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
      const elbowPos = shoulderPos.clone().addScaledVector(dir, l1 * cosA).addScaledVector(_rv3, l1 * sinA);
      const clampedWrist = shoulderPos.clone().addScaledVector(dir, d);

      aimBoneAt(arm, fore, elbowPos);
      aimBoneAt(fore, hand, clampedWrist);

      // Hand orientation: procedural hand axes (fingers +Y, palm +Z) mapped
      // onto the GLB hand local axes (fingers +Y, thumb side +Z).
      _rq.setFromAxisAngle(new THREE.Vector3(0, 1, 0), side * Math.PI / 2);
      _rq2.copy(handQuat).multiply(_rq);
      hand.parent.getWorldQuaternion(_rq);
      hand.quaternion.copy(_rq.invert().multiply(_rq2));
      hand.updateWorldMatrix(false, true);

      // Fingers from the same handshape state the procedural hand uses.
      const curlAxis = new THREE.Vector3(0, 0, 1);
      const spreadAxis = new THREE.Vector3(1, 0, 0);
      const spreadOffsets = [1.0, 0.28, -0.35, -1.05];
      const curlScale = [1.53, 1.78, 1.26];
      unit.fingers.forEach((joints, f) => {
        joints.forEach((bone, j) => {
          if (!bone) return;
          const curl = handRig.fingerState[f][j] * curlScale[j];
          _rq.setFromAxisAngle(curlAxis, side * curl);
          if (j === 0) {
            _rq2.setFromAxisAngle(spreadAxis, handRig.spread * spreadOffsets[f] * (1.0 - handRig.fingerState[f][0] * 0.65));
            _rq.multiply(_rq2);
          }
          bone.quaternion.copy(realistic.rest[bone.name]).multiply(_rq);
        });
      });
      const [abduct, opp, bend] = handRig.thumbState;
      const thumbAngles = [opp * 0.9 + abduct * 0.3, bend * 0.8, bend * 0.9];
      unit.thumb.forEach((bone, j) => {
        if (!bone) return;
        _rq.setFromAxisAngle(curlAxis, side * thumbAngles[j]);
        bone.quaternion.copy(realistic.rest[bone.name]).multiply(_rq);
      });
    }

    function updateRealistic(mouthing) {
      if (!realistic) return;
      realistic.model.position.y = torsoGroup.position.y;
      poseRealisticArm(realistic.sides.Right, curRPos, curRQuat, rightArm.handRig);
      poseRealisticArm(realistic.sides.Left, curLPos, curLQuat, leftArm.handRig);

      const expr = currentExpr;
      const open = Math.min(0.85, (expr.mouthOpen || 0) + (mouthing ? mouthing.open : 0));
      setMorph("browOuterUpLeft", (expr.browRaise || 0) * 0.9);
      setMorph("browOuterUpRight", (expr.browRaise || 0) * 0.9);
      setMorph("browInnerUp", (expr.browRaise || 0) * 0.6);
      setMorph("browDownLeft", (expr.browFurrow || 0) * 0.9);
      setMorph("browDownRight", (expr.browFurrow || 0) * 0.9);
      setMorph("mouthSmile", (expr.smile || 0) * 0.85);
      setMorph("mouthFrown", (expr.frown || 0) * 0.85);
      setMorph("jawOpen", open * 0.8);
      let blinkAmt = 0;
      if (blinkTimer > nextBlinkAt) {
        const bp = (blinkTimer - nextBlinkAt) / 0.15;
        if (bp < 1.0) blinkAmt = Math.sin(bp * Math.PI);
      }
      setMorph("eyeBlinkLeft", blinkAmt);
      setMorph("eyeBlinkRight", blinkAmt);

      const head = realistic.bones.Head;
      if (head) {
        _rq.setFromEuler(new THREE.Euler(
          headGroup.rotation.x - 0.03, headGroup.rotation.y, headGroup.rotation.z, "YXZ"));
        head.quaternion.copy(realistic.rest.Head).multiply(_rq);
      }
      const spine = realistic.bones.Spine2;
      if (spine) {
        _rq.setFromAxisAngle(new THREE.Vector3(1, 0, 0), torsoGroup.rotation.x);
        spine.quaternion.copy(realistic.rest.Spine2).multiply(_rq);
      }
    }

    const clock = new THREE.Clock();
    const curRPos = new THREE.Vector3(...REST_POSE.rPos);
    const curLPos = new THREE.Vector3(...REST_POSE.lPos);
    const _tmpEuler = new THREE.Euler(0, 0, 0, "YXZ");
    const curRQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(...REST_POSE.rRot, "YXZ"));
    const curLQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(...REST_POSE.lRot, "YXZ"));
    const targetRQuat = new THREE.Quaternion();
    const targetLQuat = new THREE.Quaternion();

    const handPipCam = new THREE.PerspectiveCamera(34, 176 / 130, 0.1, 15);
    const pipLookTarget = new THREE.Vector3(0, 1.26, 0.28);

    function createTrailRibbon(hexColor) {
      const count = 28;
      const positions = new Float32Array(count * 3);
      const colors = new Float32Array(count * 3);
      const c = new THREE.Color(hexColor);
      for (let i = 0; i < count; i++) {
        const fade = i / (count - 1);
        colors[i * 3] = c.r * fade; colors[i * 3 + 1] = c.g * fade; colors[i * 3 + 2] = c.b * fade;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
      const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.85 }));
      line.frustumCulled = false;
      scene.add(line);
      return { count, positions, geo, line, initialized: false };
    }
    const rTrail = createTrailRibbon(0x38bdf8);
    const lTrail = createTrailRibbon(0xa78bfa);

    function updateTrail(trail, vecPos, visible) {
      trail.line.visible = visible && showMotionTrails;
      if (!trail.initialized) {
        for (let i = 0; i < trail.count; i++) {
          trail.positions[i * 3] = vecPos.x; trail.positions[i * 3 + 1] = vecPos.y; trail.positions[i * 3 + 2] = vecPos.z;
        }
        trail.initialized = true;
      } else {
        for (let i = 0; i < trail.count - 1; i++) {
          trail.positions[i * 3] = trail.positions[(i + 1) * 3];
          trail.positions[i * 3 + 1] = trail.positions[(i + 1) * 3 + 1];
          trail.positions[i * 3 + 2] = trail.positions[(i + 1) * 3 + 2];
        }
        const last = (trail.count - 1) * 3;
        trail.positions[last] = vecPos.x; trail.positions[last + 1] = vecPos.y; trail.positions[last + 2] = vecPos.z;
      }
      trail.geo.attributes.position.needsUpdate = true;
    }

    function computeMouthingViseme(step, phase) {
      if (!step || !step.item) return { open: 0, width: 0 };
      const word = (step.item.gloss || "").toUpperCase();
      const idx = Math.min(word.length - 1, Math.floor(phase * word.length));
      const ch = word[idx] || "";
      const env = Math.sin(Math.min(1, phase) * Math.PI);
      const pulse = Math.abs(Math.sin(phase * Math.PI * Math.max(2, Math.min(5, word.length * 0.6))));
      if ("AO".includes(ch)) return { open: 0.34 * env * pulse, width: -0.06 * env };
      if ("EI".includes(ch)) return { open: 0.20 * env * pulse, width: 0.16 * env };
      if ("U".includes(ch)) return { open: 0.18 * env * pulse, width: -0.14 * env };
      if ("BMP".includes(ch)) return { open: 0.02, width: -0.04 };
      return { open: 0.16 * env * pulse, width: 0.04 * env };
    }

    let liveMirrorActive = false;
    let mirrorRPos = null, mirrorLPos = null, mirrorRCurls = null, mirrorLCurls = null;
    global.applyWebcamMirrorPose = function (hands) {
      liveMirrorActive = true;
      webcamMirrorTimeout = performance.now() + 900;
      hands.forEach((h, i) => {
        const isRightOnAvatar = h.label === "Right" || (hands.length === 1 && i === 0);
        const ax = (0.5 - h.palmCenter.x) * 0.72;
        const ay = 1.62 - h.palmCenter.y * 0.65;
        if (isRightOnAvatar) {
          mirrorRPos = [Math.max(-0.42, Math.min(0.18, ax)), Math.max(0.95, Math.min(1.66, ay)), 0.32];
          mirrorRCurls = h.curls;
        } else {
          mirrorLPos = [Math.max(-0.18, Math.min(0.42, ax)), Math.max(0.95, Math.min(1.66, ay)), 0.32];
          mirrorLCurls = h.curls;
        }
      });
    };

    function applyMirroredCurls(handRig, side, curls, blend) {
      if (!curls) return;
      const tOpen = curls[0] < 0.3 ? 0.9 : 0.2;
      handRig.thumbState[0] += (tOpen - handRig.thumbState[0]) * blend;
      handRig.thumbState[1] += ((1 - tOpen) * 0.85 - handRig.thumbState[1]) * blend;
      handRig.thumbState[2] += (curls[0] * 0.75 - handRig.thumbState[2]) * blend;
      handRig.thumbBase.rotation.x = handRig.thumbState[1] * 0.72;
      handRig.thumbBase.rotation.z = -side * (0.14 + handRig.thumbState[0] * 0.68 - handRig.thumbState[1] * 0.34);
      handRig.thumbOpp.rotation.z = side * (handRig.thumbState[2] * 0.52 + handRig.thumbState[1] * 0.24);
      handRig.thumbDistal.rotation.z = side * handRig.thumbState[2] * 0.88;
      handRig.fingers.forEach((f, idx) => {
        const c = curls[idx + 1] || 0;
        for (let j = 0; j < 3; j++) handRig.fingerState[idx][j] += (c - handRig.fingerState[idx][j]) * blend;
        f.mcp.rotation.x = handRig.fingerState[idx][0] * 1.53;
        f.pip.rotation.x = handRig.fingerState[idx][1] * 1.78;
        f.dip.rotation.x = handRig.fingerState[idx][2] * 1.26;
      });
    }

    function animate() {
      requestAnimationFrame(animate);
      const dt = Math.min(0.05, clock.getDelta());
      idleTime += dt;
      if (liveMirrorActive && performance.now() > webcamMirrorTimeout) liveMirrorActive = false;

      camState.theta += (camState.goalTheta - camState.theta) * 0.12;
      camState.phi += (camState.goalPhi - camState.phi) * 0.12;
      camState.radius += (camState.goalRadius - camState.radius) * 0.12;
      camState.target.lerp(camState.goalTarget, 0.12);
      camera.position.set(
        camState.target.x + camState.radius * Math.sin(camState.phi) * Math.sin(camState.theta),
        camState.target.y + camState.radius * Math.cos(camState.phi),
        camState.target.z + camState.radius * Math.sin(camState.phi) * Math.cos(camState.theta)
      );
      camera.lookAt(camState.target);

      torsoGroup.position.y = Math.sin(idleTime * 2.0) * 0.004;
      torsoGroup.rotation.x *= 0.90;

      if (!isPaused && !liveMirrorActive) {
        if (!currentStep && signQueue.length > 0) startNextStep();
        if (currentStep) {
          stepElapsed += dt * playbackSpeed;
          if (stepElapsed / targetPose.duration >= 1.0) startNextStep();
        }
      }

      const phase = currentStep ? Math.min(1.0, stepElapsed / targetPose.duration) : 0;
      const rTarget = liveMirrorActive && mirrorRPos ? mirrorRPos.slice() : targetPose.rPos.slice();
      const lTarget = liveMirrorActive && mirrorLPos ? mirrorLPos.slice() : targetPose.lPos.slice();
      const rRotTarget = liveMirrorActive ? [0.15, 0.20, 0.0] : targetPose.rRot.slice();
      const lRotTarget = liveMirrorActive ? [0.15, -0.20, 0.0] : targetPose.lRot.slice();
      if (currentStep && !liveMirrorActive) {
        applyDynamicMotion(targetPose.motion, phase, rTarget, lTarget, rRotTarget, lRotTarget);
      }

      const blendRate = 1.0 - Math.exp(-13.5 * dt * Math.max(0.7, playbackSpeed));
      curRPos.lerp(new THREE.Vector3(...rTarget), blendRate);
      curLPos.lerp(new THREE.Vector3(...lTarget), blendRate);
      _tmpEuler.set(rRotTarget[0], rRotTarget[1], rRotTarget[2], "YXZ");
      targetRQuat.setFromEuler(_tmpEuler);
      curRQuat.slerp(targetRQuat, blendRate);
      _tmpEuler.set(lRotTarget[0], lRotTarget[1], lRotTarget[2], "YXZ");
      targetLQuat.setFromEuler(_tmpEuler);
      curLQuat.slerp(targetLQuat, blendRate);

      const bodyYOffset = torsoGroup.position.y;
      const rLift = Math.max(0, (curRPos.y - 1.36) * 0.14);
      const lLift = Math.max(0, (curLPos.y - 1.36) * 0.14);
      const rFwd = Math.max(0, (curRPos.z - 0.25) * 0.12);
      const lFwd = Math.max(0, (curLPos.z - 0.25) * 0.12);
      solveArmIK(rightArm, new THREE.Vector3(-0.21, 1.38 + bodyYOffset + rLift, rFwd), curRPos);
      solveArmIK(leftArm, new THREE.Vector3(0.21, 1.38 + bodyYOffset + lLift, lFwd), curLPos);

      rightArm.handRig.root.quaternion.copy(curRQuat);
      leftArm.handRig.root.quaternion.copy(curLQuat);
      if (liveMirrorActive) {
        if (mirrorRCurls) applyMirroredCurls(rightArm.handRig, -1, mirrorRCurls, blendRate);
        if (mirrorLCurls) applyMirroredCurls(leftArm.handRig, 1, mirrorLCurls, blendRate);
      } else {
        applyHandPose(rightArm.handRig, -1, targetPose.rHand, blendRate);
        applyHandPose(leftArm.handRig, 1, targetPose.lHand, blendRate);
      }

      const rTipWorld = new THREE.Vector3(0, 0.14, 0).applyQuaternion(curRQuat).add(curRPos);
      const lTipWorld = new THREE.Vector3(0, 0.14, 0).applyQuaternion(curLQuat).add(curLPos);
      updateTrail(rTrail, rTipWorld, Boolean(currentStep || liveMirrorActive));
      updateTrail(lTrail, lTipWorld, Boolean((currentStep && targetPose.lHand !== "REST") || (liveMirrorActive && mirrorLPos)));

      for (const k of Object.keys(currentExpr)) {
        currentExpr[k] += ((targetExpr[k] || 0) - currentExpr[k]) * Math.min(1, dt * 8.0);
      }
      applyExpressionRig(currentExpr, idleTime, currentStep ? computeMouthingViseme(currentStep, phase) : { open: 0, width: 0 });
      updateRealistic(currentStep ? computeMouthingViseme(currentStep, phase) : { open: 0, width: 0 });

      const activeMid = curRPos.clone();
      if (targetPose.lHand !== "REST" || (liveMirrorActive && mirrorLPos)) activeMid.add(curLPos).multiplyScalar(0.5);
      else activeMid.x *= 0.65;
      activeMid.y = Math.max(1.06, Math.min(1.62, activeMid.y + 0.05));
      pipLookTarget.lerp(activeMid, 0.10);
      handPipCam.position.set(pipLookTarget.x + 0.06, pipLookTarget.y + 0.06, pipLookTarget.z + 0.56);
      handPipCam.lookAt(pipLookTarget);

      const w = host.clientWidth, h = Math.max(1, host.clientHeight);
      renderer.setViewport(0, 0, w, h);
      renderer.setScissor(0, 0, w, h);
      renderer.setScissorTest(true);
      renderer.setClearColor(0x000000, 0);
      renderer.clear();
      renderer.render(scene, camera);

      const studioOpen = document.getElementById("studio-drawer").classList.contains("open");
      if (showPipLens && !studioOpen && w >= 420 && h >= 300) {
        const pw = 176, ph = 130;
        const px = w - pw - 16, py = h - ph - 62;
        renderer.setViewport(px, py, pw, ph);
        renderer.setScissor(px, py, pw, ph);
        renderer.setClearColor(0x0b1324, 0.96);
        renderer.clear();
        renderer.render(scene, handPipCam);
      }
      renderer.setScissorTest(false);
    }
    animate();

    new ResizeObserver(() => {
      const w = host.clientWidth, h = Math.max(1, host.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    }).observe(host);

    return {
      enqueueTranslation,
      setCameraPreset,
      setPlaybackSpeed: (v) => { playbackSpeed = parseFloat(v) || 1.0; },
      togglePause: () => {
        isPaused = !isPaused;
        document.getElementById("btn-pause").textContent = isPaused ? "Resume" : "Pause";
      },
      replayLast: () => { if (lastTranslation) enqueueTranslation(lastTranslation); },
      clearQueue: () => {
        signQueue = []; currentStep = null; activeTimeline = [];
        targetPose = clonePose(REST_POSE);
        targetExpr = Object.assign({}, EXPRESSIONS.NEUTRAL);
        document.getElementById("sign-now").textContent = "READY";
        document.getElementById("queue-count").textContent = "0 queued";
        renderGlossStrip([], -1);
      },
      togglePipLens: () => {
        showPipLens = !showPipLens;
        document.getElementById("btn-pip").classList.toggle("active", showPipLens);
        document.getElementById("pip-frame").style.display = showPipLens ? "block" : "none";
      },
      toggleMotionTrails: () => {
        showMotionTrails = !showMotionTrails;
        document.getElementById("btn-trails").classList.toggle("active", showMotionTrails);
      },
      isPipVisible: () => showPipLens,
    };
  }

  global.initAvatarEngine = initAvatarEngine;
})(window);
