package com.tom.cpm.blockbench.tools.view;

import com.tom.cpm.blockbench.PluginStart;
import com.tom.cpm.blockbench.format.CPMCodec;
import com.tom.cpm.blockbench.proxy.Animation;
import com.tom.cpm.blockbench.proxy.Timeline;
import com.tom.cpm.blockbench.tools.anim.AnimToolSupport;
import com.tom.cpm.blockbench.util.PlusPrefs;

import jsinterop.base.Js;
import jsinterop.base.JsPropertyMap;

/**
 * CPM+ (beta44) 'Corpo na pose do jogo (prévia)': in Animate mode the vanilla body takes the pose Minecraft gives it
 * in the state of the selected animation (its CPM type; physics layers copy it), so an animation / physics layer is
 * judged on the body as the game shows it. The CPM editor shows none of the whole-body turns (swim, elytra, sleep,
 * death).
 * <ul>
 * <li>Parts (PlayerModelSetup, CPM's copy of the vanilla model): walk / run / crouch-walk limb swing on the timeline's
 * clock (cycles 0.546 / 0.472 / 1.82 s, limb swing amount 0.863 / 1 / 0.26 = speed x 4 per tick, the game's values at
 * 4.317 / 5.612 / 1.295 blocks/s), crouch offsets, riding legs and arms, head pitch when swimming / flying. Added on
 * top of the animated pose in 'display_animation_frame' (Blockbench resets the meshes on every preview). MC to
 * Blockbench: X and Y turns change sign, Z does not; Y offsets change sign, X offsets too.</li>
 * <li>Whole body (LivingEntityRenderer / PlayerRenderer.setupRotations, client 1.21.1, about the feet, entity axes =
 * Blockbench axes): swimming / crawling XP(-90) + translate(0, -1, 0.3) blocks, elytra XP(-90), sleeping
 * ZP(90)·YP(270), dying ZP(90 f), f = min(1, sqrt((t - 0.05) 1.6)). On Project.model_3d, put back when the pose ends,
 * when leaving Animate mode, on project change and on unload (FastAnimPreview sees model_3d change and updates
 * everything).</li>
 * </ul>
 * The look direction is straight ahead (in game swimming and elytra add the view pitch). View only: nothing goes
 * into the project, the export or the undo history. Off by default; remembered.
 */
public final class GamePosePreview {
	private GamePosePreview() {
	}

	static final String PREF = "cpmplus.gamePose.on";
	private static boolean on;
	private static Object toggle;

	public static boolean isOn() {
		return on;
	}

	public static void install() {
		on = PlusPrefs.getBool(PREF, false);
		PluginStart.addEventListener("display_animation_frame", e -> frame());
		PluginStart.addEventListener("select_mode", e -> later());
		PluginStart.addEventListener("unselect_mode", e -> reset());
		PluginStart.addEventListener("select_project", e -> later());
		PluginStart.addEventListener("unselect_project", e -> reset());
	}

	/** after Blockbench finished the mode / project switch */
	private static void later() {
		elemental2.dom.DomGlobal.setTimeout(a -> refresh(), 0);
	}

	public static void uninstall() {
		reset();
	}

	public static void setToggle(Object tg) {
		toggle = tg;
	}

	public static void set(boolean v) {
		on = v;
		PlusPrefs.set(PREF, v);
		refresh();
	}

	/** redraws through Blockbench's preview (which calls frame()), or puts the body back */
	static void refresh() {
		if (!on || !CPMCodec.isCPM() || !AnimToolSupport.animateMode()) {
			reset();
			return;
		}
		AnimToolSupport.refreshPreview();
	}

	/** every preview frame (Animator.preview, Animate mode) */
	static void frame() {
		if (!CPMCodec.isCPM() || !AnimToolSupport.animateMode()) {
			reset();
			return;
		}
		// a tool is measuring the animation (FK -> IK, IK control key, physics...): what it samples must be the
		// animation alone, the game's swing is not in the export (beta44: FK -> IK baked the walk swing in)
		if (sampling()) return;
		if (forced()) {
			// CPM+ IK window, 'Ver no jogo': the pose it asks for on its own clock, whatever is selected
			try {
				applyForced();
			} catch (Throwable e) {
				reset();
			}
		} else if (on) {
			Animation a = Animation.selected;
			String pose = a != null && a.type != null ? a.type.trim().toLowerCase(java.util.Locale.ROOT) : "";
			try {
				apply(a, pose, Timeline.time, a != null ? a.length : 0);
			} catch (Throwable e) {
				reset();
			}
		} else reset();
		// the game's Copy Transforms on top of everything (beta44 rodada 38: CPM's editor and Blockbench showed none)
		try {
			copies();
		} catch (Throwable e) {
			// a broken copy must not stop the preview
		}
	}

	/**
	 * CPM's Copy Transform (CopyTransformEffect.apply, after every animation and the game's pose, in export order =
	 * outliner depth first): the copied turn axes of the source times 'multiply', added (additive) or in place of the
	 * part's own turn; 'cv' hides the part with its source. Blockbench and CPM differ only by a sign per axis, the same
	 * for every part, so a copy maps mesh to mesh unchanged. Position / scale copies are not shown (the roots' game
	 * offsets are not in the meshes).
	 */
	static native void copies() /*-{
		var w = $wnd, all = w.Group.all;
		if (!all) return;
		var list = null;
		for (var i = 0; i < all.length; i++) {
			var g = all[i], s = g.cpm_copy_transform;
			if (s && typeof s === 'string' && g.parent !== 'root' && g.mesh) (list || (list = [])).push(g);
		}
		if (!list) return;
		if (list.length > 1) {
			var order = new Map(), n = 0;
			var walk = function (arr) { for (var j = 0; j < arr.length; j++) { var x = arr[j]; if (x instanceof w.Group) { order.set(x, n++); walk(x.children || []); } } };
			walk(w.Outliner.root || []);
			list.sort(function (a, b) { return (order.get(a) || 0) - (order.get(b) || 0); });
		}
		list.forEach(function (g) {
			var c;
			try { c = JSON.parse(g.cpm_copy_transform); } catch (e) { return; }
			var src = c && c.uuid && w.OutlinerNode.uuids[c.uuid];
			if (!src || !src.mesh) return;
			var m = c.multiply == null ? 1 : +c.multiply, r = g.mesh.rotation, sr = src.mesh.rotation;
			if (c.rx) r.x = (c.additive ? r.x : 0) + sr.x * m;
			if (c.ry) r.y = (c.additive ? r.y : 0) + sr.y * m;
			if (c.rz) r.z = (c.additive ? r.z : 0) + sr.z * m;
			if (c.cv && !src.mesh.visible) g.mesh.visible = false;
		});
	}-*/;

	/** rig_plus.js 'Ver no jogo': window.__cpmplusPosePreview = {pose, time} while it plays */
	private static native boolean forced() /*-{
		var f = $wnd.__cpmplusPosePreview;
		return !!(f && f.pose);
	}-*/;

	/** the forced pose with every playing animation (the model's own animations of that pose) as the game would */
	private static native void applyForced() /*-{
		var w = $wnd, f = w.__cpmplusPosePreview;
		var playing = (w.Animation.all || []).filter(function (a) { return a.playing; });
		@com.tom.cpm.blockbench.tools.view.GamePosePreview::apply(Lcom/tom/cpm/blockbench/proxy/Animation;Ljava/lang/String;DD)(playing, String(f.pose), +f.time || 0, 0);
	}-*/;

	private static native boolean sampling() /*-{
		return !!$wnd.__cpmplusNoStepped;
	}-*/;

	/**
	 * whole body back to rest (the parts go back by themselves on the next preview). The turned model is remembered:
	 * Blockbench clears Project before 'unselect_mode' / 'unselect_project' when switching projects.
	 */
	public static native void reset() /*-{
		var m = $wnd.__cpmplusPoseModel;
		$wnd.__cpmplusPoseModel = null;
		if (!m || !m.userData || !m.userData.cpmplusPose) return;
		var k = m.userData.cpmplusPose;
		m.quaternion.copy(k.q);
		m.position.copy(k.p);
		delete m.userData.cpmplusPose;
		m.updateMatrixWorld(true);
	}-*/;

	/**
	 * The game's own motion of the vanilla parts in a pose at time t (s) of an animation of length len, added to the
	 * root meshes (PlayerModelSetup). Punch: attackTime = t / len (CPM maps the whole timeline of a value pose onto
	 * it), looking straight ahead.
	 * Like the game (RootModelElement): nothing on a part with 'disable vanilla animations' (cpm_dva), nor on a part
	 * a NON-additive anim has keys on (it replaces the game's pose of that part instead of adding to it).
	 */
	public static native void vanillaParts(Object anim, String pose, double t, double len) /*-{
		var w = $wnd, PI = Math.PI;
		// ---- MC deltas [xRot, yRot, zRot, x, y, z] per vanilla part
		var d = {};
		var add = function (n, v) {
			var o = d[n] || (d[n] = [0, 0, 0, 0, 0, 0]);
			for (var i = 0; i < 6; i++) o[i] += v[i] || 0;
		};
		var gait = { walking: [0.546, 0.863], running: [0.472, 1], sneak_walk: [1.82, 0.26] }[pose];
		if (gait) {
			var ph = 2 * PI * t / gait[0], lsa = gait[1];
			add('right_arm', [Math.cos(ph + PI) * lsa]);
			add('left_arm', [Math.cos(ph) * lsa]);
			add('right_leg', [Math.cos(ph) * 1.4 * lsa]);
			add('left_leg', [Math.cos(ph + PI) * 1.4 * lsa]);
		}
		if (pose === 'sneaking' || pose === 'sneak_walk') {
			add('body', [0.5, 0, 0, 0, 3.2, 0]);
			add('head', [0, 0, 0, 0, 4.2, 0]);
			add('right_arm', [0.4, 0, 0, 0, 3.2, 0]);
			add('left_arm', [0.4, 0, 0, 0, 3.2, 0]);
			add('right_leg', [0, 0, 0, 0, 0.2, 4]);
			add('left_leg', [0, 0, 0, 0, 0.2, 4]);
		}
		if (pose === 'riding') {
			add('right_arm', [-PI / 5]);
			add('left_arm', [-PI / 5]);
			add('right_leg', [-1.4137167, PI / 10, 0.07853982]);
			add('left_leg', [-1.4137167, -PI / 10, -0.07853982]);
		}
		if (pose === 'swimming' || pose === 'crawling' || pose === 'flying') add('head', [-PI / 4]);
		if ((pose === 'punch_right' || pose === 'punch_left') && len > 0) {
			// HumanoidModel.setupAttackAnimation (PlayerModelSetup:241), rest arms at x = -5 / +5 (MC)
			var at = Math.max(0, Math.min(1, t / len)), left = pose === 'punch_left';
			if (at > 0) {
				var by = Math.sin(Math.sqrt(at) * 2 * PI) * 0.2 * (left ? -1 : 1);
				var f = 1 - at; f = f * f; f = f * f; f = 1 - f;
				var f1 = Math.sin(f * PI), f2 = Math.sin(at * PI) * 0.7 * 0.75;
				add('body', [0, by]);
				add('right_arm', [0, by, 0, 5 - Math.cos(by) * 5, 0, Math.sin(by) * 5]);
				add('left_arm', [by, by, 0, Math.cos(by) * 5 - 5, 0, -Math.sin(by) * 5]);
				add(left ? 'left_arm' : 'right_arm', [-(f1 * 1.2 + f2), by * 2, Math.sin(at * PI) * -0.4]);
			}
		}
		// armour roots copy a vanilla part in game (RootModelType.copyFrom); cape / elytra have their own motion: left alone
		var follows = { armor_helmet: 'head', armor_body: 'body', armor_leggings_body: 'body', armor_left_arm: 'left_arm',
			armor_right_arm: 'right_arm', armor_left_leg: 'left_leg', armor_left_foot: 'left_leg', armor_right_leg: 'right_leg',
			armor_right_foot: 'right_leg' };
		// only the top-level nodes (every frame: a heavy model has thousands of folders)
		(w.Outliner.root || []).forEach(function (g) {
			var v = g instanceof w.Group && g.mesh && !g.cpm_dva && d[follows[g.name] || g.name];
			if (!v) return;
			// anim: one animation or every animation of the pose (Physics sampling)
			var list = Array.isArray(anim) ? anim : anim ? [anim] : [];
			for (var i = 0; i < list.length; i++) {
				var a = list[i];
				if (a.cpm_additive !== false) continue;
				var ba = a.animators && a.animators[g.uuid];
				if (ba && ((ba.rotation && ba.rotation.length) || (ba.position && ba.position.length) || (ba.scale && ba.scale.length))) return;
			}
			var mesh = g.mesh;
			mesh.rotation.x -= v[0];
			mesh.rotation.y -= v[1];
			mesh.rotation.z += v[2];
			mesh.position.x -= v[3];
			mesh.position.y -= v[4];
			mesh.position.z += v[5];
		});
	}-*/;

	private static native void apply(Animation anim, String pose, double t, double len) /*-{
		var w = $wnd, T = w.THREE, P = w.Project, m = P && P.model_3d;
		if (!T || !m) return;
		var PI = Math.PI;
		@com.tom.cpm.blockbench.tools.view.GamePosePreview::vanillaParts(Ljava/lang/Object;Ljava/lang/String;DD)(anim, pose, t, len);
		// ---- whole body (about the feet)
		var X = new T.Vector3(1, 0, 0), Y = new T.Vector3(0, 1, 0), Z = new T.Vector3(0, 0, 1);
		var q = null, pos = null;
		if (pose === 'swimming' || pose === 'crawling') {
			q = new T.Quaternion().setFromAxisAngle(X, -PI / 2);
			pos = new T.Vector3(0, -16, 4.8).applyQuaternion(q);// translate(0, -1, 0.3) blocks in the turned frame
		} else if (pose === 'flying') {
			q = new T.Quaternion().setFromAxisAngle(X, -PI / 2);
		} else if (pose === 'sleeping') {
			q = new T.Quaternion().setFromAxisAngle(Z, PI / 2).multiply(new T.Quaternion().setFromAxisAngle(Y, 3 * PI / 2));
		} else if (pose === 'dying') {
			var f = Math.min(1, Math.sqrt(Math.max(0, t - 0.05) * 1.6));
			q = new T.Quaternion().setFromAxisAngle(Z, PI / 2 * f);
		}
		if (q) {
			if (w.__cpmplusPoseModel && w.__cpmplusPoseModel !== m) @com.tom.cpm.blockbench.tools.view.GamePosePreview::reset()();
			if (!m.userData.cpmplusPose) m.userData.cpmplusPose = { q: m.quaternion.clone(), p: m.position.clone() };
			w.__cpmplusPoseModel = m;
			var k = m.userData.cpmplusPose;
			m.quaternion.copy(k.q).multiply(q);
			m.position.copy(k.p);
			if (pos) m.position.add(pos);
		} else if (m.userData.cpmplusPose) {
			@com.tom.cpm.blockbench.tools.view.GamePosePreview::reset()();
		}
	}-*/;

	/** test hook gamePose({on, time}) -&gt; {on, pose, state: {q, p, parts}} after a redraw at 'time' */
	public static Object hook(JsPropertyMap<Object> o) {
		if (o.get("on") != null)set(Js.isTruthy(o.get("on")));
		if (o.get("time") != null)Timeline.setTime(Js.asDouble(o.get("time")));
		AnimToolSupport.refreshPreview();
		JsPropertyMap<Object> r = JsPropertyMap.of();
		r.set("on", on);
		r.set("pose", Animation.selected != null ? Animation.selected.type : null);
		r.set("state", state());
		return r;
	}

	private static native Object state() /*-{
		var P = $wnd.Project, m = P && P.model_3d;
		if (!m) return null;
		var r = { q: [m.quaternion.x, m.quaternion.y, m.quaternion.z, m.quaternion.w], p: [m.position.x, m.position.y, m.position.z], parts: {} };
		($wnd.Group.all || []).forEach(function (g) {
			if (g.parent === 'root' && g.mesh) r.parts[g.name] = [g.mesh.rotation.x, g.mesh.rotation.y, g.mesh.rotation.z, g.mesh.position.x, g.mesh.position.y, g.mesh.position.z];
		});
		return r;
	}-*/;
}
