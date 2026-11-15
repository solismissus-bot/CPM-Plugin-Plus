package com.tom.cpm.blockbench.features;

import com.tom.cpm.blockbench.PluginStart;
import com.tom.cpm.blockbench.PlusMenus;
import com.tom.cpm.blockbench.PlusMenus.Cond;
import com.tom.cpm.blockbench.convert.CpmModelView;
import com.tom.cpm.blockbench.convert.ProjectConvert;

/**
 * Feature installer of package W1-IMPORT (CPM+ v0.8). Created empty by W0B-INFRA; only W1-IMPORT fills it.
 * PluginStart calls install() once per plugin start (inside its own try/catch: a failure here never stops the
 * plugin from loading) and uninstall() when the plugin unloads. Register everything through the shared helpers
 * (PlusMenus, CPMCodec.registerProperty, PluginStart.addEventListener ...) so it is removed on unload.
 * <p>
 * CPM+ &gt; Abrir .cpmmodel (só visualizar): CpmModelView. File &gt; Open, drag &amp; drop and the format page
 * button reach it too (CPMCodec).
 */
public final class W1ImportInstall {
	private W1ImportInstall() {
	}

	public static void install() {
		PlusMenus.add(PlusMenus.TOP, PlusMenus.action("cpmplus_w1io_viewmodel", "cpmplus.w1io.viewer.open", "visibility", Cond.ALWAYS, ProjectConvert::openModel));
		PlusMenus.add(PlusMenus.TOP, PlusMenus.action("cpmplus_w1io_editmodel", "cpmplus.w1io.viewer.openEdit", "edit", Cond.ALWAYS, ProjectConvert::editModel));
		// CPM+ (beta40): only shown while a .cpmmodel is open view-only
		PlusMenus.add(PlusMenus.TOP, PlusMenus.action("cpmplus_w1io_viewer_edit", "cpmplus.w1io.viewer.edit", "edit", Cond.CPM_ONLY, CpmModelView::isViewOnly, CpmModelView::makeEditable));
		PluginStart.addEventListener("finished_edit", CpmModelView::onEdit);
		// CPM+ test mode only: the animations of a .cpmmodel (base64) played by CPM's engine (beta40.2 checks)
		com.tom.cpm.blockbench.PlusTestHooks.register("cpmmodel.sample", o -> com.tom.cpm.web.client.render.RenderSystem.withContext(() -> {
			try {
				String b64 = String.valueOf(jsinterop.base.Js.asPropertyMap(o).get("b64"));
				return elemental2.promise.Promise.resolve((Object) CpmModelView.sampleB64(b64));
			} catch (java.io.IOException e) {
				throw new RuntimeException(e);// the test hook turns it into a rejected promise with the stack
			}
		}));
	}

	public static void uninstall() {
	}
}
