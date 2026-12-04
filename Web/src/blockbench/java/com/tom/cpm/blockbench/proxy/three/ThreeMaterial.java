package com.tom.cpm.blockbench.proxy.three;

import com.tom.cpm.blockbench.util.MaterialGroup;

import jsinterop.annotations.JsOverlay;
import jsinterop.annotations.JsPackage;
import jsinterop.annotations.JsProperty;
import jsinterop.annotations.JsType;
import jsinterop.base.JsPropertyMap;

@JsType(isNative = true, namespace = JsPackage.GLOBAL, name = "$$ugwt_m_THREE.ShaderMaterial_$$")
public class ThreeMaterial {
	public JsPropertyMap<ThreeUniform<?>> uniforms;

	public int blendSrc, blendDst, blendSrcAlpha, blendDstAlpha, blending;

	@JsProperty(name = "cpm_materialGroup")
	public MaterialGroup materialGroup;

	/**
	 * CPM+ (beta44): the plugin load that made materialGroup. Blockbench's shared materials outlive a plugin reload /
	 * update, and a group object left by another build has other field names: reading it gave the cubes with glow and
	 * no painted face the material 'false', and then every redraw (so every undo) threw until Blockbench was restarted.
	 */
	@JsProperty(name = "cpm_materialGroupLoad")
	public Object materialGroupLoad;

	@JsOverlay
	public final MaterialGroup getMaterialGroup() {
		if(materialGroup == null || materialGroupLoad != MaterialGroup.LOAD)setMaterialGroup(new MaterialGroup(this));
		return materialGroup;
	}

	@JsOverlay
	public final void setMaterialGroup(MaterialGroup g) {
		materialGroup = g;
		materialGroupLoad = MaterialGroup.LOAD;
	}
}
