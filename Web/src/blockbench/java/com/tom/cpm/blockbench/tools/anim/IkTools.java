package com.tom.cpm.blockbench.tools.anim;

import java.util.ArrayList;
import java.util.List;

import com.tom.cpl.util.ItemSlot;
import com.tom.cpm.blockbench.proxy.Animation;
import com.tom.cpm.blockbench.proxy.Group;
import com.tom.cpm.blockbench.proxy.OutlinerElement;
import com.tom.cpm.blockbench.proxy.Undo.UndoData;
import com.tom.cpm.blockbench.tools.bend.BendLimb;
import com.tom.cpm.blockbench.util.IdUtil;
import com.tom.cpm.blockbench.util.PlusDialogs;
import com.tom.cpm.blockbench.util.PlusUndo;
import com.tom.cpm.shared.model.PlayerModelParts;

import elemental2.core.JsArray;
import jsinterop.base.Js;
import jsinterop.base.JsPropertyMap;

/**
 * CPM+ (beta44) IK, "puxar pela ponta" (Blockbench's own IK: a null object whose ik_target / ik_source / ik_pole name
 * the chain; FABRIK in the preview, Animation.sampleIK for the bake). What this adds is the setup in one click:
 * <ul>
 * <li>The chain comes from the selection: an arm / leg (made bendable first when it is not, same look), its
 * elbow / knee, the last link of any chain (the source is its top-most folder below the body part), or two folders
 * (start and end). One folder alone (no chain) = it turns to look at the control.</li>
 * <li>The effector is a new empty folder '&lt;tip&gt;_ponta' (never exported) at the far end of the tip, because Blockbench's
 * IK puts the target on the PIVOT of the target folder (the start of the last link, not its end).</li>
 * <li>The control 'IK &lt;tip&gt;' sits at the outliner root (so moving the body never drags it), on the tip; arms and
 * legs get a pole ('Pólo') behind the elbow / in front of the knee, so they never bend the wrong way.</li>
 * <li>In Animate mode the control gets a key at the playhead where the tip is shown (nothing jumps): the IK only runs
 * in animations where the control has position keys. The export bakes it into rotations by itself
 * (BlockbenchExport, {@link #sample}), the project keeps the control.</li>
 * </ul>
 */
public final class IkTools {
	private IkTools() {
	}

	static String t(String key, Object... args) {
		return args.length == 0 ? PlusDialogs.tr(key) : PlusDialogs.trf(key, args);
	}

	/** what the selection asks for */
	static final class Chain {
		Group source, tip, limb;
		/** a real piece pulled by the control with its rotation locked (the ankle), instead of an empty '_ponta' */
		Group target;
		String error;
		boolean needsJoint;
	}

	static Chain chain(List<Group> sel) {
		Chain c = new Chain();
		if (sel.isEmpty())return fail(c, "cpmplus.ik.err.select");
		if (sel.size() == 2) {
			Group a = sel.get(0), b = sel.get(1);
			if (isUnder(b, a)) {
				c.source = a;
				c.tip = b;
			} else if (isUnder(a, b)) {
				c.source = b;
				c.tip = a;
			} else return fail(c, "cpmplus.ik.err.two");
			return c;
		}
		if (sel.size() > 2)return fail(c, "cpmplus.ik.err.select");
		Group g = sel.get(0);
		Group limb = limbOf(g);
		if (limb != null) {
			c.limb = limb;
			c.source = limb;
			c.tip = joint(limb);
			if (c.tip == null)c.needsJoint = true;
			return c;
		}
		if (g.parent == Group.ROOT)return fail(c, "cpmplus.ik.err.root");
		// any chain: up to the top-most folder below the body part
		Group s = g;
		int guard = 0;
		while (guard++ < 500 && s.parent instanceof Group && ((Group) s.parent).parent != Group.ROOT && s.parent != Group.ROOT)s = (Group) s.parent;
		c.source = s;
		c.tip = g;
		return c;
	}

	private static Chain fail(Chain c, String key) {
		c.error = key;
		return c;
	}

	static boolean isUnder(Group g, Group anc) {
		Object p = g.parent;
		int guard = 0;
		while (p instanceof Group && guard++ < 500) {
			if (p == anc)return true;
			p = ((Group) p).parent;
		}
		return false;
	}

	/** the arm / leg root of g (g itself, or g is its elbow / knee), else null */
	static Group limbOf(Group g) {
		Group r = g.parent == Group.ROOT ? g : g.parent instanceof Group && ((Group) g.parent).parent == Group.ROOT ? (Group) g.parent : null;
		if (r == null || !BendLimb.isLimb(r))return null;
		PlayerModelParts p = BendLimb.part(r.name);
		if (p == PlayerModelParts.BODY)return null;
		if (r != g && joint(r) != g)return null;
		return r;
	}

	/** the elbow / knee folder (bend marker, or the name it gets; the marker does not survive a .cpmproject) */
	static Group joint(Group limb) {
		Group j = BendLimb.findJoint(limb);
		if (j != null)return j;
		String n = limb.name + BendLimb.jointSuffix(BendLimb.part(limb.name));
		if (limb.children != null)for (int i = 0; i < limb.children.length; i++) {
			Object o = limb.children.getAt(i);
			if (o instanceof Group && n.equals(((Group) o).name))return (Group) o;
		}
		return null;
	}

	// ====================================================================== actions

	/** CPM+ &gt; Animação &gt; IK: criar controle */
	public static void createAction() {
		Chain c = chain(AnimToolSupport.selectedGroups());
		if (c.error != null) {
			PlusDialogs.block(t(c.error));
			return;
		}
		if (c.needsJoint) {
			PlusDialogs.confirm("cpmplus_ik_bend", "cpmplus.ik.title", t("cpmplus.ik.askBend", c.limb.name), () -> {
				Group j = makeJoint(c.limb);
				if (j == null)return;
				c.tip = j;
				report(create(c));
			}, null);
			return;
		}
		report(create(c));
	}

	/** CPM+ &gt; Animação &gt; IK: pés no chão (both legs, made bendable when needed) */
	public static void feetAction() {
		limbsAction(false);
	}

	/** CPM+ &gt; Animação &gt; IK: corpo inteiro (rodada 39): the feet as above + a control on each arm, in one click */
	public static void bodyAction() {
		limbsAction(true);
	}

	private static void limbsAction(boolean arms) {
		List<Group> limbs = new ArrayList<>();
		boolean anyLeg = false;
		for (Group g : AnimxUtil.vanillaRoots()) {
			PlayerModelParts p = BendLimb.part(g.name);
			boolean leg = p == PlayerModelParts.LEFT_LEG || p == PlayerModelParts.RIGHT_LEG;
			if (leg || (arms && (p == PlayerModelParts.LEFT_ARM || p == PlayerModelParts.RIGHT_ARM)))limbs.add(g);
			anyLeg |= leg;
		}
		if (limbs.isEmpty() || (!arms && !anyLeg)) {
			PlusDialogs.block(t(arms ? "cpmplus.ik.err.noLimbs" : "cpmplus.ik.err.noLegs"));
			return;
		}
		List<Group> missing = new ArrayList<>();
		for (Group l : limbs)if (joint(l) == null)missing.add(l);
		Runnable go = () -> {
			int n = 0;
			for (Group l : limbs) {
				Group j = joint(l);
				if (j == null)j = makeJoint(l);
				if (j == null)return;
				if (controlOf(j) != null)continue;
				Chain c = new Chain();
				c.limb = l;
				c.source = l;
				c.tip = j;
				PlayerModelParts p = BendLimb.part(l.name);
				if (p == PlayerModelParts.LEFT_LEG || p == PlayerModelParts.RIGHT_LEG) {
					// pé firme (ESTUDO rodada 33): the sole stays flat while the shin turns; no ankle possible -> old tip
					Group knee = j;
					c.target = inEdit(() -> {
						Group a = ankle(knee, l.name + "_tornozelo", t("cpmplus.ik.undo.ankle", l.name));
						if (a != null)return a;
						// a knee of several pieces (splitJoint): its sub-folders are cut too, pivot in the middle of the sole
						Object r = splitJoint(knee, BendLimb.uniqueGroupName(l.name + "_tornozelo"), soleOf(knee) + 2, "center", null, t("cpmplus.ik.undo.ankle", l.name));
						return r instanceof Group ? (Group) r : null;
					});
					if (c.target != null)IdUtil.resetIds(c.target);
				}
				if (create(c) != null)n++;
			}
			PlusDialogs.done(t(arms ? "cpmplus.ik.bodyDone" : "cpmplus.ik.feetDone", n));
		};
		if (missing.isEmpty())go.run();
		else PlusDialogs.confirm("cpmplus_ik_bend", "cpmplus.ik.title", t(arms ? "cpmplus.ik.askBendBody" : "cpmplus.ik.askBendLegs"), go, null);
	}

	/** the model has an IK control (the 'tirar o IK' action) */
	public static native boolean hasControls() /*-{
		var all = $wnd.NullObject ? $wnd.NullObject.all : [];
		for (var i = 0; i < all.length; i++) if (all[i].ik_target) return true;
		return false;
	}-*/;

	/** Blockbench's own 'Bake IK' on the selected animation (the keys can then be edited by hand) */
	public static native void bakeAction() /*-{
		var b = $wnd.BarItems && $wnd.BarItems.bake_ik_animation;
		if (b) b.click();
	}-*/;

	private static void report(Object control) {
		if (control == null)return;
		PlusDialogs.toast(t(AnimToolSupport.animateMode() && Animation.selected != null ? "cpmplus.ik.doneAnim" : "cpmplus.ik.doneEdit"), "precision_manufacturing", 9000, null);
	}

	/**
	 * the ankle of a knee folder: the bottom 2 px of its cubes (Fatiar on the texture grid: same look) move into a new
	 * folder `name` with its pivot at the cut, in the middle of the sole. Cubes turned on their own and sub-folders stay
	 * with the shin. Reuses an ankle made before. null when the knee has no straight cube taller than the cut.
	 */
	private static native Group ankle(Group knee, String name, String label) /*-{
		var w = $wnd, kids = knee.children || [];
		for (var i = 0; i < kids.length; i++) if (kids[i] instanceof w.Group && kids[i].name === name) return kids[i];
		var core = @com.tom.cpm.blockbench.tools.art.ArtCore::core()();
		var S = core.modules && core.modules.model_slice, M = core.modules && core.modules.model;
		if (!S || !M) return null;
		var straight = function (c) { return !c.rotation || (c.rotation[0] == 0 && c.rotation[1] == 0 && c.rotation[2] == 0); };
		var cubes = kids.filter(function (c) { return c instanceof w.Cube && straight(c); });
		if (!cubes.length) return null;
		// heights from the boxes WITHOUT inflate: the skin and its 2nd layer (trouser leg) are cut at the same height
		var bot = function (c) { return Math.min(c.from[1], c.to[1]); }, top = function (c) { return Math.max(c.from[1], c.to[1]); };
		var sole = Infinity;
		cubes.forEach(function (c) { sole = Math.min(sole, bot(c)); });
		var cut = sole + 2, plans = [], below = [];
		cubes.forEach(function (c) {
			if (top(c) <= cut + 1e-4) below.push(c);
			else if (bot(c) < cut - 1e-4) {
				var p = S.slicePlan(c, { axis: 'y', mode: 'at', at: cut - S.vbox(c).lo[1] });
				if (p.pieces && p.pieces.length == 2) plans.push(p);
			}
		});
		if (!plans.length) return null;// nothing reaches above the cut: the whole foot is one block, no ankle
		var all = S.apply(plans, label) || [];
		// apply returns each cube's pieces in order, bottom first (the cube itself keeps its ids)
		for (var i = 0; i < plans.length; i++) if (all[2 * i]) below.push(all[2 * i]);
		var lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
		below.forEach(function (c) {
			var vb = S.vbox(c);
			lo[0] = Math.min(lo[0], vb.lo[0]); hi[0] = Math.max(hi[0], vb.hi[0]);
			lo[1] = Math.min(lo[1], vb.lo[2]); hi[1] = Math.max(hi[1], vb.hi[2]);
		});
		// Blockbench 5 removes a new folder on Ctrl+Z only when it is listed in 'groups' of the entry
		var g = M.edit(label, { outliner: true, elements: below, groups: [] }, function () {
			var a = new w.Group({ name: name, origin: [(lo[0] + hi[0]) / 2, cut, (lo[1] + hi[1]) / 2] }).addTo(knee).init();
			below.forEach(function (c) { c.addTo(a); });
			return a;
		}, function (a) { return { outliner: true, elements: below, groups: a ? [a] : [] }; });
		M.refresh();
		return g;
	}-*/;

	/**
	 * runs a change of the model's pieces in Edit mode (Membros dobráveis / Fatiar refuse Animate mode: the pose shown
	 * would be cut into the pieces) and comes back to Animate mode on the same animation, so the IK tools stay one click
	 */
	static <T> T inEdit(java.util.function.Supplier<T> body) {
		Animation a = AnimToolSupport.animateMode() ? Animation.selected : null;
		if (!AnimToolSupport.animateMode())return body.get();
		setMode("edit", null);
		try {
			return body.get();
		} finally {
			setMode("animate", a);
		}
	}

	private static native void setMode(String id, Animation a) /*-{
		var m = $wnd.Modes && $wnd.Modes.options[id];
		if (m && !m.selected) m.select();
		if (a && a.select) a.select();
	}-*/;

	/** Membros dobráveis with its defaults (one undo entry); the joint or null (message shown) */
	static Group makeJoint(Group limb) {
		return inEdit(() -> makeJoint0(limb));
	}

	private static Group makeJoint0(Group limb) {
		BendLimb.Opts o = new BendLimb.Opts();
		o.root = limb.name;
		BendLimb.Plan p = BendLimb.plan(o);
		if (p.error != null) {
			// a limb built from several pieces (thigh + boot, sleeve + bracer...: his Missus) is not the one vanilla cube
			// Membros dobráveis bends: its pieces are cut at the knee / elbow and the lower ones go into the joint
			PlayerModelParts part = BendLimb.part(limb.name);
			if (part != null && part != PlayerModelParts.BODY) {
				boolean leg = part == PlayerModelParts.LEFT_LEG || part == PlayerModelParts.RIGHT_LEG;
				ItemSlot slot = part == PlayerModelParts.RIGHT_ARM ? ItemSlot.RIGHT_HAND : part == PlayerModelParts.LEFT_ARM ? ItemSlot.LEFT_HAND : null;
				Object r = splitJoint(limb, BendLimb.uniqueGroupName(limb.name + BendLimb.jointSuffix(part)), jointHeight(limb, leg),
						leg ? "front" : "back", slot != null ? BendLimb.findSlot(limb, slot) : null, t("cpmplus.ik.undo.joint", limb.name));
				if (r instanceof Group)return (Group) r;
				String why = splitWhy(r);
				PlusDialogs.block(p.errorText() + (why != null ? "\n\n" + why : ""));
				return null;
			}
			PlusDialogs.block(p.errorText());
			return null;
		}
		List<BendLimb.Plan> l = new ArrayList<>();
		l.add(p);
		BendLimb.Result r = BendLimb.apply(l);
		return r.joints.isEmpty() ? null : r.joints.get(0);
	}

	/** the vanilla knee (6 px above the sole) / elbow (4 px below the shoulder pivot), following a moved root */
	static double jointHeight(Group limb, boolean leg) {
		double y = limb.origin != null ? limb.origin.y : leg ? 12 : 22;
		return leg ? y - 6 : y - 4;
	}

	/** the lowest real box under a folder (model space, before turns) */
	static native double soleOf(Group g) /*-{
		var lo = Infinity;
		g.forEachChild(function (c) {
			if (!c.from || !c.to) return;
			if (Math.abs(c.to[1] - c.from[1]) < 1e-4) return;
			lo = Math.min(lo, c.from[1], c.to[1]);
		}, $wnd.Cube, true);
		return lo;
	}-*/;

	/** the reason splitJoint gave ("rot:name"...), as a line for the message; null when none */
	static String splitWhy(Object r) {
		if (!(r instanceof String))return null;
		String s = (String) r;
		int i = s.indexOf(':');
		String kind = i < 0 ? s : s.substring(0, i), name = i < 0 ? "" : s.substring(i + 1);
		switch (kind) {
case "rot": return t("cpmplus.ik.split.rot", name);
		case "slice": return t("cpmplus.ik.split.slice", name);
		case "other": return t("cpmplus.ik.split.other", name);
		default: return null;
		}
	}

	/**
	 * CPM+ (beta44): the joint of a limb made of several pieces, Membros dobráveis being for the one vanilla cube. At
	 * height `cut` (model space, before the sub-folders' own turns): straight cubes crossing it are cut (Fatiar on the
	 * texture grid: same look), everything below goes into the new folder `name` (pivot on the cut, at the edge that
	 * must stay closed: 'front' = -Z for knees, 'back' = +Z for elbows, 'center'), a sub-folder crossing it gets a copy
	 * '<name>_baixo' there with the same pivot, turn, CPM options and keys in every animation (a toggle hides both
	 * halves, a moving folder moves both: the new joints are at rest in every animation that exists, so the look is the
	 * same everywhere). Refused (nothing changed): a crossing turned cube, a cube the texture grid cannot cut. `lower`
	 * (the hand item slot) goes down whatever its height.
	 * Returns the new folder, or a reason "rot:name" / "slice:name" / "other:name" / "nothing".
	 */
	static native Object splitJoint(Group limb, String name, double cut, String edge, Group lower, String label) /*-{
		var w = $wnd, T = w.THREE, EPS = 1e-4;
		var core = @com.tom.cpm.blockbench.tools.art.ArtCore::core()();
		var S = core.modules && core.modules.model_slice, M = core.modules && core.modules.model;
		if (!S || !M) return 'other:model_slice';
		var straight = function (c) { return !c.rotation || (c.rotation[0] == 0 && c.rotation[1] == 0 && c.rotation[2] == 0); };
		// height span of real boxes (CPM folders carry a zero-size cube of their own: ignored, it stays put)
		var span = function (n) {
			var lo = Infinity, hi = -Infinity;
			var f = function (c) {
				if (!c.from || !c.to) return;
				var a = Math.min(c.from[1], c.to[1]), b = Math.max(c.from[1], c.to[1]);
				if (b - a < EPS) return;
				lo = Math.min(lo, a); hi = Math.max(hi, b);
			};
			if (n instanceof w.Cube) f(n); else if (n.forEachChild) n.forEachChild(f, w.Cube, true);
			return [lo, hi];
		};
		// the animations where a folder has keys (any channel: rotation... cpm_visibility, cpm_color)
		var keyedIn = function (g) {
			return w.Animation.all.filter(function (a) {
				var b = a.animators && a.animators[g.uuid];
				return b && Object.keys(b.channels || {}).some(function (ch) { return b[ch] && b[ch].length; });
			});
		};
		var mirrors = [], moves = [], slices = [], err = null;
		var walk = function (src, dst) {
			(src.children || []).slice().forEach(function (c) {
				if (err) return;
				if (lower && c === lower) { moves.push([c, dst]); return; }
				var sp = span(c);
				if (!(sp[1] > sp[0])) return;
				if (sp[1] <= cut + EPS) { moves.push([c, dst]); return; }
				if (sp[0] >= cut - EPS) {
					// the hand slot may sit inside a folder above the cut
					if (lower && c instanceof w.Group && c.forEachChild) {
						var has = false; c.forEachChild(function (x) { if (x === lower) has = true; }, w.Group, true);
						if (has) { mirrors.push({ g: c, dst: dst }); walk(c, mirrors.length - 1); }
					}
					return;
				}
				if (c instanceof w.Cube) {
					if (!straight(c)) { err = 'rot:' + c.name; return; }
					slices.push([c, dst]);
					return;
				}
				if (c instanceof w.Group) {
mirrors.push({ g: c, dst: dst });
					walk(c, mirrors.length - 1);
					return;
				}
				err = 'other:' + c.name;
			});
		};
		walk(limb, -1);
		if (err) return err;
		if (!moves.length && !slices.length) return 'nothing';
		var plans = [];
		for (var i = 0; i < slices.length; i++) {
			var c = slices[i][0];
			var p = S.slicePlan(c, { axis: 'y', mode: 'at', at: cut - S.vbox(c).lo[1] });
			if (!p.pieces || p.pieces.length != 2) return 'slice:' + c.name;
			plans.push(p);
		}
		// pivot (before anything moves; Edit mode = rest pose): middle of the lower boxes on the cut, at the closed edge,
		// in the frame of the folder the first of them sits in (a turned sleeve folder turns the pivot with it)
		// the pieces the player sees first (a first-person-only copy, hidden in CPM, must not place the elbow)
		var hidden = function (c) { for (var n = c; n && n !== limb; n = n.parent) if (n.cpm_hidden) return true; return false; };
		var lo, hi, frame, onlyShown;
		var addBox = function (c) {
			if (!c.from || !c.to) return;
			if (Math.abs(c.to[1] - c.from[1]) < EPS && Math.abs(c.to[0] - c.from[0]) < EPS) return;
			if (onlyShown && hidden(c)) return;
			if (!frame) frame = c.parent instanceof w.Group ? c.parent : null;
			lo[0] = Math.min(lo[0], c.from[0], c.to[0]); hi[0] = Math.max(hi[0], c.from[0], c.to[0]);
			lo[1] = Math.min(lo[1], c.from[2], c.to[2]); hi[1] = Math.max(hi[1], c.from[2], c.to[2]);
		};
		for (var pass = 0; pass < 2; pass++) {
			lo = [Infinity, Infinity]; hi = [-Infinity, -Infinity]; frame = null; onlyShown = pass == 0;
			slices.forEach(function (s) { addBox(s[0]); });
			moves.forEach(function (m) { if (m[0] instanceof w.Cube) addBox(m[0]); else if (m[0] !== lower) m[0].forEachChild(addBox, w.Cube, true); });
			if (lo[0] !== Infinity) break;
		}
		if (lo[0] === Infinity) return 'nothing';
		var pz = edge === 'front' ? lo[1] : edge === 'back' ? hi[1] : (lo[1] + hi[1]) / 2;
		var pivot = [(lo[0] + hi[0]) / 2, cut, pz];
		if (frame && frame !== limb && frame.mesh && w.Project.model_3d) {
			frame.mesh.updateWorldMatrix(true, false);
			var v = new T.Vector3(pivot[0] - frame.origin[0], pivot[1] - frame.origin[1], pivot[2] - frame.origin[2]).applyMatrix4(frame.mesh.matrixWorld);
			w.Project.model_3d.worldToLocal(v);
			pivot = [v.x, v.y, v.z];
		}
		var all = plans.length ? (S.apply(plans, label) || []) : [];
		var bottoms = [];
		for (var i = 0; i < plans.length; i++) if (all[2 * i]) bottoms.push([all[2 * i], slices[i][1]]);
		var elems = bottoms.map(function (b) { return b[0]; });
		moves.forEach(function (m) { if (m[0] instanceof w.Cube) elems.push(m[0]); });
		var names = {}; w.Group.all.forEach(function (g) { names[g.name] = 1; });
		var uniq = function (n) { var k = n, i = 2; while (names[k]) k = n + i++; names[k] = 1; return k; };
		// the copies' keys: an empty animator per copy BEFORE the undo snapshot, so Ctrl+Z empties it again
		var anims = [];
		mirrors.forEach(function (m) {
			m.uuid = w.guid();
			m.anims = keyedIn(m.g);
			m.anims.forEach(function (a) {
				if (anims.indexOf(a) < 0) anims.push(a);
				a.animators[m.uuid] = new w.BoneAnimator(m.uuid, a, m.g.name + '_baixo');
			});
		});
		var made = M.edit(label, { outliner: true, elements: elems, groups: [], animations: anims }, function () {
			var joint = new w.Group({ name: name, origin: pivot }).addTo(limb).init();
			var dstOf = function (k) { return k < 0 ? joint : mirrors[k].made; };
			mirrors.forEach(function (m) {
				var g = m.g;
				var n = new w.Group({ name: uniq(g.name + '_baixo'), origin: g.origin.slice(), rotation: (g.rotation || [0, 0, 0]).slice() }, m.uuid).addTo(dstOf(m.dst)).init();
				n.visibility = g.visibility;
				if (g['export'] === false) n['export'] = false;
				// CPM options that change how the part is drawn or moved (cpm_data = ids / item slot: not copied)
				n.cpm_hidden = g.cpm_hidden; n.cpm_dva = g.cpm_dva; n.cpm_copy_transform = g.cpm_copy_transform;
				m.anims.forEach(function (a) {
					var from = a.animators[g.uuid], to = a.animators[m.uuid];
					to.name = n.name;
					Object.keys(from.channels || {}).forEach(function (ch) { (from[ch] || []).forEach(function (k) { to.addKeyframe(k.getUndoCopy()); }); });
				});
				m.made = n;
			});
			moves.forEach(function (m) { m[0].addTo(dstOf(m[1])); });
			bottoms.forEach(function (b) { b[0].addTo(dstOf(b[1])); });
			return joint;
		}, function (j) { return { outliner: true, elements: elems, groups: [j].concat(mirrors.map(function (m) { return m.made; })), animations: anims }; });
		M.refresh();
		return made;
	}-*/;

	/** the IK control whose chain ends at tip (through its '_ponta' effector), or null */
	static native Object controlOf(Group tip) /*-{
		var all = $wnd.NullObject ? $wnd.NullObject.all : [];
		for (var i = 0; i < all.length; i++) {
			var t = $wnd.OutlinerNode.uuids[all[i].ik_target];
			if (t && (t === tip || t.parent === tip)) return all[i];
		}
		return null;
	}-*/;

	/** builds the effector, the control (+ pole) and the key in ONE undo entry; returns the control */
	static Object create(Chain c) {
		Object existing = controlOf(c.tip);
		if (existing != null) {
			PlusDialogs.block(t("cpmplus.ik.err.exists", c.tip.name));
			return null;
		}
		boolean anim = AnimToolSupport.animateMode() && Animation.selected != null;
		Animation a = anim ? Animation.selected : null;
		PlayerModelParts part = c.limb != null ? BendLimb.part(c.limb.name) : null;
		// a player's arm is pulled by the middle of its palm (the end of the 12 px arm, 1 px out from the shoulder
		// pivot), not by the far corner of whatever is drawn on the forearm
		// ponytail: the wide arm's number; a slim arm's palm is 0.5 px further in
		boolean palm = (part == PlayerModelParts.LEFT_ARM || part == PlayerModelParts.RIGHT_ARM) && c.target == null;
		double[] tip = !palm ? Physics.tipOf(c.tip, new ArrayList<>())
				: new double[] {c.limb.origin.x + Math.signum(c.limb.origin.x) - c.tip.origin.x, c.limb.origin.y - 12 - c.tip.origin.y, c.limb.origin.z - c.tip.origin.z};
		// pole: in front of the knee (-Z is the front), behind the elbow
		double poleZ = part == PlayerModelParts.LEFT_LEG || part == PlayerModelParts.RIGHT_LEG ? -10 : part != null ? 10 : 0;
		Object[] made = new Object[4];
		UndoData before = PlusUndo.structBefore(c.tip);
		if (a != null)before.animations = new Animation[] {a};
		PlusUndo.run(t("cpmplus.ik.undo", c.tip.name), before, () -> {
			UndoData d = PlusUndo.structAfter(new Group[] {c.tip, (Group) made[0]}, made[2] != null ? new OutlinerElement[] {Js.uncheckedCast(made[1]), Js.uncheckedCast(made[2])} : new OutlinerElement[] {Js.uncheckedCast(made[1])}, null);
			if (a != null)d.animations = new Animation[] {a};
			return d;
		}, () -> {
			// the player's limbs get names a person reads ('IK Mão direita', 'Cotovelo direito (lado da dobra)')
			String key = part != null && c.limb != null ? part.name().toLowerCase(java.util.Locale.ROOT) : null;
			String ctlName = key != null ? t("cpmplus.ik.name." + key) : "IK " + c.tip.name;
			String poleName = key != null ? t("cpmplus.ik.poleName." + key) : t("cpmplus.ik.pole") + " " + c.tip.name;
			JsArray<Object> r = Js.uncheckedCast(build(c.tip, c.source, c.target, tip, poleZ, c.tip.name + "_ponta", ctlName, poleName, a));
			made[0] = r.getAt(0);
			made[1] = r.getAt(1);
			made[2] = r.getAt(2);
			if (c.target == null)IdUtil.resetIds((Group) made[0]);
		});
		AnimToolSupport.refreshPreview();
		return made[1];
	}

	/**
	 * [effector folder, control, pole or null]. Positions are in the model's space (Project.model_3d), at rest; with an
	 * animation, the control gets a key at the playhead = where the tip is shown now minus its rest place.
	 */
	private static native Object build(Group tip, Group source, Group target, double[] tipLocal, double poleZ, String effName, String ctlName, String poleName, Animation anim) /*-{
		var w = $wnd, T = w.THREE, root = w.Project.model_3d, eff = target;
		if (!eff) {
			eff = new w.Group({ name: effName, origin: [tip.origin[0] + tipLocal[0], tip.origin[1] + tipLocal[1], tip.origin[2] + tipLocal[2]] }).addTo(tip).init();
			eff['export'] = false;
			eff.createUniqueName && eff.createUniqueName();
		}
		var local = function (g) {
			var v = new T.Vector3();
			g.mesh.updateWorldMatrix(true, false);
			g.mesh.getWorldPosition(v);
			if (root) root.worldToLocal(v);
			return v;
		};
		var shown = null;
		if (anim) {
			w.Canvas.updateAllBones && w.Canvas.updateAllBones();
			w.__cpmplusNoStepped = true;// the animation alone: no stepped preview, no game pose on top
			try {
				if (w.Animator.preview) w.Animator.preview();
				shown = local(eff);
			} finally {
				w.__cpmplusNoStepped = false;
			}
			w.Animator.showDefaultPose(true);
		} else if (w.Canvas.updateAllBones) w.Canvas.updateAllBones();
		var rest = local(eff);
		var ctl = new w.NullObject({ name: ctlName, position: [rest.x, rest.y, rest.z] }).addTo().init();
		ctl.ik_target = eff.uuid;
		ctl.ik_source = source.uuid;
		// a real piece keeps the turn it has in the world (Blockbench's own lock, baked by 'Bake IK' / our export)
		if (target) ctl.lock_ik_target_rotation = true;
		ctl.createUniqueName && ctl.createUniqueName();
		var pole = null;
		if (poleZ) {
			var j = local(tip);
			pole = new w.NullObject({ name: poleName, position: [j.x, j.y, j.z + poleZ] }).addTo().init();
			pole.createUniqueName && pole.createUniqueName();
			ctl.ik_pole = pole.uuid;
		}
		if (anim) {
			var ba = anim.getBoneAnimator(ctl);
			ba.createKeyframe({ x: shown.x - rest.x, y: shown.y - rest.y, z: shown.z - rest.z }, w.Timeline.time, 'position', false, false);
			ba.addToTimeline && ba.addToTimeline();
			if (w.Animator.preview) w.Animator.preview();
		}
		ctl.select && ctl.select();
		return [eff, ctl, pole];
	}-*/;

	// ====================================================================== FK -> IK

	/**
	 * CPM+ &gt; Animação &gt; IK: 'converter esta animação para IK' (FK -&gt; IK, ESTUDO rodada 11): the chain of the
	 * selection, or every arm / leg with rotation keys in the selected animation. The tip's path is recorded first,
	 * the controls are made, the control gets keys where the chain had keys, then every frame is checked and keys are
	 * added where the tip is more than 0.25 px off (up to 4 passes); the chain's rotation keys go (the IK turns those
	 * bones now). The report gives the worst tip / elbow-knee distance. Twist the animator gave a bone by hand is lost
	 * (IK never twists): it shows in the elbow-knee number.
	 */
	public static void fkToIkAction() {
		Animation a = Animation.selected;
		if (!AnimToolSupport.animateMode() || a == null) {
			PlusDialogs.block(t("cpmplus.ik.fk.err.noAnim"));
			return;
		}
		List<Chain> chains = new ArrayList<>();
		List<Group> sel = AnimToolSupport.selectedGroups();
		if (!sel.isEmpty()) {
			Chain c = chain(sel);
			if (c.error != null) {
				PlusDialogs.block(t(c.error));
				return;
			}
			chains.add(c);
		} else {
			for (Group g : AnimxUtil.vanillaRoots()) {
				PlayerModelParts p = BendLimb.part(g.name);
				if (p != PlayerModelParts.LEFT_ARM && p != PlayerModelParts.RIGHT_ARM && p != PlayerModelParts.LEFT_LEG && p != PlayerModelParts.RIGHT_LEG)continue;
				Group j = joint(g);
				if (!hasRotKeys(a, g) && (j == null || !hasRotKeys(a, j)))continue;
				Chain c = new Chain();
				c.limb = g;
				c.source = g;
				c.tip = j;
				c.needsJoint = j == null;
				chains.add(c);
			}
		}
		if (chains.isEmpty()) {
			PlusDialogs.block(t("cpmplus.ik.fk.err.nothing", a.name));
			return;
		}
		boolean ask = false;
		for (Chain c : chains)ask |= c.needsJoint;
		Runnable go = () -> fkToIk(a, chains);
		if (ask)PlusDialogs.confirm("cpmplus_ik_bend", "cpmplus.ik.title", t("cpmplus.ik.fk.askBend"), go, null);
		else go.run();
	}

	static void fkToIk(Animation a, List<Chain> chains) {
		List<String> notes = new ArrayList<>();
		List<Chain> todo = new ArrayList<>();
		for (Chain c : chains) {
			if (c.needsJoint) {
				Group j = makeJoint(c.limb);
				if (j == null)return;
				c.tip = j;
				c.needsJoint = false;
			}
			Object ctl = controlOf(c.tip);
			if (ctl != null && hasPosKeys(a, ctl)) {
				notes.add(t("cpmplus.ik.fk.note.already", c.tip.name));
				continue;
			}
			todo.add(c);
		}
		if (todo.isEmpty()) {
			PlusDialogs.info("cpmplus_ik_fk_done", "cpmplus.ik.title", notes);
			return;
		}
		int n = todo.size();
		Group[] tips = new Group[n];
		double[] tipLocal = new double[n * 3];
		Object[] bones = new Object[n];
		for (int i = 0; i < n; i++) {
			Chain c = todo.get(i);
			tips[i] = c.tip;
			Object had = controlOf(c.tip);
			double[] tl = had != null ? effLocal(had, c.tip) : Physics.tipOf(c.tip, new ArrayList<>());
			System.arraycopy(tl, 0, tipLocal, i * 3, 3);
			JsArray<Group> b = new JsArray<>();
			for (Group g = c.tip; g != null; g = g.parent instanceof Group ? (Group) g.parent : null) {
				b.push(g);
				if (g == c.source)break;
			}
			bones[i] = b;
		}
		double fps = Math.max(20, Math.min(60, a.snapping > 0 ? a.snapping : 20));
		// 1. the hand-made motion of every tip (and of the elbow / knee), before anything changes
		JsPropertyMap<Object> fk = fkSample(a, tips, tipLocal, fps);
		// 2. the controls (one undo entry each, like 'criar controle')
		Object[] ctls = new Object[n];
		for (int i = 0; i < n; i++) {
			Object ctl = controlOf(tips[i]);
			if (ctl == null)ctl = create(todo.get(i));
			if (ctl == null)return;
			ctls[i] = ctl;
		}
		// 3. keys + check, one undo entry for the animation
		double[][] res = new double[1][];
		PlusUndo.run(t("cpmplus.ik.fk.undo", a.name), UndoData.make(a), () -> UndoData.make(a), () -> res[0] = fkWrite(a, ctls, bones, fk, fps));
		AnimToolSupport.refreshPreview();
		List<String> lines = new ArrayList<>();
		lines.add(t("cpmplus.ik.fk.done", n, (int) res[0][2], px(res[0][0])));
		if (res[0][1] > 0.5)lines.add(t("cpmplus.ik.fk.note.plane", px(res[0][1])));
		lines.addAll(notes);
		PlusDialogs.info("cpmplus_ik_fk_done", "cpmplus.ik.title", lines);
	}

	private static String px(double v) {
		return com.tom.cpm.blockbench.util.KeyMath.fmt(v, 2).replace('.', ',');
	}

	/** where the control's target sits, from the tip's pivot (rest) */
	private static native double[] effLocal(Object ctl, Group tip) /*-{
		var e = $wnd.OutlinerNode.uuids[ctl.ik_target];
		return e ? [e.origin[0] - tip.origin[0], e.origin[1] - tip.origin[1], e.origin[2] - tip.origin[2]] : [0, 0, 0];
	}-*/;

	private static native boolean hasRotKeys(Animation a, Group g) /*-{
		var ba = g && a.animators[g.uuid];
		return !!(ba && ba.rotation && ba.rotation.length);
	}-*/;

	private static native boolean hasPosKeys(Animation a, Object n) /*-{
		var ba = n && a.animators[n.uuid];
		return !!(ba && ba.position && ba.position.length);
	}-*/;

	/** {times, eff: per time [x, y, z per tip], joint: per time [x, y, z per tip pivot]} in Project.model_3d space */
	private static native JsPropertyMap<Object> fkSample(Animation anim, Group[] tips, double[] tipLocal, double fps) /*-{
		var w = $wnd, T = w.THREE, A = w.Animator, TL = w.Timeline, root = w.Project.model_3d;
		var len = anim.length, steps = Math.max(1, Math.round(len * fps)), times = [], eff = [], joint = [], save = TL.time;
		for (var k = 0; k <= steps; k++) times.push(Math.min(len, k / fps));
		try {
			for (var k = 0; k < times.length; k++) {
				TL.time = times[k];
				A.showDefaultPose(true);
				A.stackAnimations([anim], false);
				var e = [], j = [];
				for (var i = 0; i < tips.length; i++) {
					var g = tips[i];
					g.mesh.updateWorldMatrix(true, false);
					var v = new T.Vector3(tipLocal[3 * i], tipLocal[3 * i + 1], tipLocal[3 * i + 2]).applyMatrix4(g.mesh.matrixWorld);
					var p = new T.Vector3().setFromMatrixPosition(g.mesh.matrixWorld);
					if (root) { root.worldToLocal(v); root.worldToLocal(p); }
					e.push(v.x, v.y, v.z);
					j.push(p.x, p.y, p.z);
				}
				eff.push(e);
				joint.push(j);
			}
		} finally {
			TL.time = save;
			if (A.resetLastValues) A.resetLastValues();
		}
		return { times: times, eff: eff, joint: joint };
	}-*/;

	/** writes the control keys, refines them, clears the chain's rotation keys; [worst tip px, worst joint px, keys] */
	private static native double[] fkWrite(Animation anim, Object[] ctls, Object[] bones, JsPropertyMap<Object> fk, double fps) /*-{
		var w = $wnd, T = w.THREE, A = w.Animator, TL = w.Timeline, root = w.Project.model_3d;
		var times = fk.times, n = ctls.length, save = TL.time, want = {}, keys = 0;
		want[0] = 1;
		want[times.length - 1] = 1;
		// the hand-made keys' times are where the motion was designed: start there
		for (var i = 0; i < n; i++) bones[i].forEach(function (b) {
			var ba = anim.animators[b.uuid];
			if (ba && ba.rotation) ba.rotation.forEach(function (k) { want[Math.min(times.length - 1, Math.max(0, Math.round(k.time * fps)))] = 1; });
		});
		for (var i = 0; i < n; i++) {
			bones[i].forEach(function (b) {
				var ba = anim.animators[b.uuid];
				if (ba && ba.rotation) ba.rotation.slice().forEach(function (k) { k.remove(); });
			});
			var cba = anim.getBoneAnimator(ctls[i]);
			cba.position.slice().forEach(function (k) { k.remove(); });
		}
		var rest = [];
		for (var i = 0; i < n; i++) rest.push(ctls[i].position.slice());
		var put = function (k) {
			for (var i = 0; i < n; i++) {
				var e = fk.eff[k], cba = anim.getBoneAnimator(ctls[i]);
				var kf = cba.createKeyframe({ x: e[3 * i] - rest[i][0], y: e[3 * i + 1] - rest[i][1], z: e[3 * i + 2] - rest[i][2] }, times[k], 'position', false, false);
				if (kf) kf.interpolation = 'catmullrom';
				keys++;
			}
		};
		for (var k in want) put(+k);
		var effOf = ctls.map(function (c) { return w.OutlinerNode.uuids[c.ik_target]; });
		var jointOf = bones.map(function (b) { return b[0]; });
		var at = function (g) {
			g.mesh.updateWorldMatrix(true, false);
			var v = new T.Vector3().setFromMatrixPosition(g.mesh.matrixWorld);
			if (root) root.worldToLocal(v);
			return v;
		};
		var worst = [0, 0];
		var measure = function () {
			var d = [];
			worst = [0, 0];
			for (var k = 0; k < times.length; k++) {
				TL.time = times[k];
				A.preview();
				var m = 0;
				for (var i = 0; i < n; i++) {
					var e = at(effOf[i]), j = at(jointOf[i]);
					var de = Math.hypot(e.x - fk.eff[k][3 * i], e.y - fk.eff[k][3 * i + 1], e.z - fk.eff[k][3 * i + 2]);
					var dj = Math.hypot(j.x - fk.joint[k][3 * i], j.y - fk.joint[k][3 * i + 1], j.z - fk.joint[k][3 * i + 2]);
					m = Math.max(m, de);
					worst[0] = Math.max(worst[0], de);
					worst[1] = Math.max(worst[1], dj);
				}
				d.push(m);
			}
			return d;
		};
		try {
			w.__cpmplusNoStepped = true;// measure the animation alone: no stepped preview, no game pose on top
			// per pass, a key only at the WORST frame between two neighbouring keys (Douglas-Peucker style): few keys,
			// easy to adjust by hand; at most every frame after enough passes
			for (var pass = 0; pass < 12; pass++) {
				var d = measure(), added = 0, at0 = 0;
				for (var k = 1; k < d.length; k++) {
					if (!want[k] && k < d.length - 1) continue;
					var worstK = -1, worstD = 0.25;
					for (var j = at0 + 1; j < k; j++) if (d[j] > worstD) { worstD = d[j]; worstK = j; }
					if (worstK >= 0) { want[worstK] = 1; put(worstK); added++; }
					at0 = k;
				}
				if (!added) break;
			}
			measure();
		} finally {
			w.__cpmplusNoStepped = false;
			TL.time = save;
			A.preview();
		}
		return [worst[0], worst[1], keys];
	}-*/;

	// ====================================================================== export

	/**
	 * The IK of one animation baked by Blockbench itself (Animation.sampleIK at fps samples per second, the same values
	 * its 'Bake IK' writes as keys), or null when no control has position keys in it: {fps, times (keys of the controls),
	 * bones: {uuid: [x0, y0, z0, x1, ...]}} in Blockbench key degrees.
	 */
	public static native JsPropertyMap<Object> sample(Animation anim, double fps) /*-{
		var w = $wnd;
		if (!w.NullObject || !anim || !anim.sampleIK) return null;
		var times = [], any = false;
		w.NullObject.all.forEach(function (n) {
			if (!n.ik_target) return;
			var ba = anim.animators[n.uuid];
			if (!ba || !ba.position || !ba.position.length) return;
			any = true;
			ba.position.forEach(function (k) { times.push(k.time); });
		});
		if (!any) return null;
		var sel = w.Animation.selected, playing = anim.playing;
		var out = {};
		try {
			w.Animation.selected = anim;// the control's animated place is read only for the selected animation
			var s = anim.sampleIK(fps);
			for (var uuid in s) {
				var node = w.OutlinerNode.uuids[uuid];
				var arr = [];
				s[uuid].forEach(function (smp) {
					var v = smp.array.slice(), e = smp.euler;
					// same correction as Blockbench's 'Bake IK' for a bone with its own rest rotation
					if (node && node.rotation && !(node.rotation[0] == 0 && node.rotation[1] == 0 && node.rotation[2] == 0) && node.scene_object && node.scene_object.fix_rotation) {
						var fix = node.scene_object.fix_rotation;
						var q = new w.THREE.Quaternion().setFromEuler(fix), add = new w.THREE.Quaternion().setFromEuler(e);
						q.premultiply(add);
						var r = new w.THREE.Euler().setFromQuaternion(q, fix.order);
						v = [(r.x - fix.x) * 180 / Math.PI, (r.y - fix.y) * 180 / Math.PI, (r.z - fix.z) * 180 / Math.PI];
					}
					arr.push(v[0], v[1], v[2]);
				});
				out[uuid] = arr;
			}
		} finally {
			w.Animation.selected = sel;
			anim.playing = playing;
		}
		return { fps: fps, times: times, bones: out, len: anim.length, loop: anim.loop == 'loop' };
	}-*/;

	/** IK rotation (Blockbench key degrees) of one bone at time t, linear between samples; null = not in the IK */
	public static double[] at(JsPropertyMap<Object> ik, String uuid, double time) {
		if (ik == null)return null;
		JsPropertyMap<Object> bones = Js.uncheckedCast(ik.get("bones"));
		Object o = bones.get(uuid);
		if (o == null)return null;
		JsArray<Double> a = Js.uncheckedCast(o);
		int n = a.length / 3;
		if (n == 0)return null;
		double fps = Js.asDouble(ik.get("fps"));
		double x = Math.max(0, time * fps);
		int i = (int) Math.floor(x);
		double f = x - i;
		int j = i + 1;
		if (i >= n - 1) {
			// Blockbench stops sampling before the end (t <= length with a float step): a loop closes on its first
			// sample at t = length, anything else holds the last one
			double len = Js.asDouble(ik.get("len")), lastT = (n - 1) / fps;
			if (!Js.isTruthy(ik.get("loop")) || len <= lastT + 1e-6)return new double[] {Js.asDouble(a.getAt(3 * n - 3)), Js.asDouble(a.getAt(3 * n - 2)), Js.asDouble(a.getAt(3 * n - 1))};
			i = n - 1;
			j = 0;
			f = Math.min(1, (time - lastT) / (len - lastT));
		}
		double[] r = new double[3];
		for (int k = 0; k < 3; k++) {
			double v0 = Js.asDouble(a.getAt(3 * i + k)), v1 = Js.asDouble(a.getAt(3 * j + k));
			r[k] = v0 + (v1 - v0) * f;
		}
		return r;
	}

	/** uuids of the bones the IK of this sample moves */
	public static native JsArray<String> bones(JsPropertyMap<Object> ik) /*-{
		return ik ? Object.keys(ik.bones) : [];
	}-*/;

	/** a null object that is an IK control or the pole of one (not an 'unsupported element' for the export) */
	public static native boolean isIkNode(Object e) /*-{
		if (!e || !$wnd.NullObject || !(e instanceof $wnd.NullObject)) return false;
		if (e.ik_target) return true;
		var all = $wnd.NullObject.all;
		for (var i = 0; i < all.length; i++) if (all[i].ik_pole === e.uuid) return true;
		return false;
	}-*/;
}
