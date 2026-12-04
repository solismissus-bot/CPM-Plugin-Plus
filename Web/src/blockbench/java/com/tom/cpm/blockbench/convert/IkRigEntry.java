package com.tom.cpm.blockbench.convert;

import java.nio.charset.StandardCharsets;
import java.util.Map;

import elemental2.core.Global;
import com.tom.cpm.blockbench.tools.art.ArtCore;
import com.tom.cpm.shared.editor.Editor;
import com.tom.cpm.shared.editor.elements.ModelElement;

import elemental2.dom.DomGlobal;
import jsinterop.base.JsPropertyMap;

/**
 * CPM+ (beta44): the IK rig inside the .cpmproject. A project file only holds what the game needs, so the IK is
 * written as plain animation frames; this class also writes the plugin's own entry (which CPM ignores) with the
 * controls, their settings and their keys, and hands it back to rig_plus.js when the project is opened. A folder is
 * named in it by the store id of the CPM element it became: the id the animations of the same file use (the folder's
 * NAME does not survive: a folder with one box comes back named after the box).
 */
public final class IkRigEntry {
	public static final String PATH = "cpmplus_ik.json";
	private static Map<String, ModelElement> lookup;
	private static Editor lookupEditor;

	private IkRigEntry() {
	}

	/** an export check: which element each Blockbench folder became in this export */
	public static void remember(Editor editor, BlockbenchExport exp) {
		lookupEditor = editor;
		lookup = exp.getUuidLookup();
	}

	/** after the elements got their ids, before the zip is written; an editor that is not this export's is left alone */
	static void write(Editor editor) {
		if(lookup == null || lookupEditor != editor)return;
		try {
			JsPropertyMap<Object> ids = JsPropertyMap.of();
			lookup.forEach((uuid, me) -> ids.set(uuid, String.valueOf(me.storeID)));
			String rig = ArtCore.rigCall("rigData", Global.JSON.stringify(ids));
			if(rig != null && !rig.isEmpty())editor.project.setEntry(PATH, rig.getBytes(StandardCharsets.UTF_8));
			else editor.project.delete(PATH);
		} catch (Throwable e) {
			DomGlobal.console.warn("CPM+: the IK rig was not written into the project", e);
		} finally {
			lookup = null;
			lookupEditor = null;
		}
	}

	/** an after-import hook: the entry of the project just opened goes back to the IK module */
	public static void read(Editor editor, BlockbenchImport imp) {
		try {
			byte[] b = editor.project.getEntry(PATH);
			if(b == null || b.length == 0)return;
			JsPropertyMap<Object> groups = JsPropertyMap.of();
			imp.getElementGroups().forEach((me, g) -> groups.set(String.valueOf(me.storeID), g.uuid));
			JsPropertyMap<Object> arg = JsPropertyMap.of("rig", new String(b, StandardCharsets.UTF_8), "groups", groups);
			ArtCore.rigCall("restore", Global.JSON.stringify(arg));
		} catch (Throwable e) {
			DomGlobal.console.warn("CPM+: the IK rig of the project was not restored", e);
		}
	}
}
