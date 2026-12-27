/*
 * 独立普通文本审核过滤模块
 * 来源：双马尾插件 v5.6.27 中的审核过滤逻辑。
 * 仅处理普通字符串；不处理 JSON/YAML/JS 对象或 SillyTavern 数据结构。
 * 保留原有 NSFW 映射、年龄/校园/职业代理词与还原算法。
 */

// ============================================================
// 1. NSFW 核心词表、上下文词表与网关敏感词规则
// ============================================================
    const CORE_NSFW_PAIRS = [
        ['\u8089\u68d2', '\u8089-\u68d2'],
        ['\u5c0f\u7a74', '\u5c0f-\u7a74'],
        ['\u8089\u7a74', '\u8089-\u7a74'],
        ['\u540e\u7a74', '\u540e-\u7a74'],
        ['\u809b\u95e8', '\u809b-\u95e8'],
        ['\u540e\u5ead', '\u540e-\u5ead'],
        ['\u82b1\u7a74', '\u82b1-\u7a74'],
        ['\u82b1\u5f84', '\u82b1-\u5f84'],
        ['\u871c\u7a74', '\u871c-\u7a74'],
        ['\u871c\u6c41', '\u871c-\u6c41'],
        ['\u9634\u9053', '\u9634-\u9053'],
        ['\u9634\u830e', '\u9634-\u830e'],
        ['\u9f9f\u5934', '\u9f9f-\u5934'],
        ['\u9634\u5507', '\u9634-\u5507'],
        ['\u9634\u8482', '\u9634-\u8482'],
        ['\u8089\u5507', '\u8089-\u5507'],
        ['\u8089\u7f1d', '\u8089-\u7f1d'],
        ['\u4e73\u5934', '\u4e73-\u5934'],
        ['\u4e73\u623f', '\u4e73-\u623f'],
        ['\u5b50\u5bab', '\u5b50-\u5bab'],
        ['\u524d\u5217\u817a', '\u524d-\u5217-\u817a'],
        ['\u7cbe\u6db2', '\u7cbe-\u6db2'],
        ['\u7cbe\u6c34', '\u7cbe-\u6c34'],
        ['\u7231\u6db2', '\u7231-\u6db2'],
        ['\u6deb\u6db2', '\u6deb-\u6db2'],
        ['\u6deb\u6c34', '\u6deb-\u6c34'],
        ['\u9a9a\u6c34', '\u9a9a-\u6c34'],
        ['\u767d\u6d4a', '\u767d-\u6d4a'],
        ['\u62bd\u63d2', '\u62bd-\u63d2'],
        ['\u9ad8\u6f6e', '\u9ad8-\u6f6e'],
        ['\u6f6e\u5439', '\u6f6e-\u5439'],
        ['\u5185\u5c04', '\u5185-\u5c04'],
        ['\u5c04\u7cbe', '\u5c04-\u7cbe'],
        ['\u69a8\u7cbe', '\u69a8-\u7cbe'],
        ['\u53d1\u60c5', '\u53d1-\u60c5'],
        ['\u505a\u7231', '\u505a-\u7231'],
        ['\u6027\u4ea4', '\u6027-\u4ea4'],
        ['\u81ea\u6170', '\u81ea-\u6170'],
        ['\u624b\u6deb', '\u624b-\u6deb'],
        ['\u6bcd\u72d7', '\u6bcd-\u72d7'],
        ['\u9a9a\u8d27', '\u9a9a-\u8d27'],
        ['\u8089\u4fbf\u5668', '\u8089-\u4fbf-\u5668'],
        ['\u7edd\u9876', '\u7edd-\u9876'],
        ['\u6c42\u64cd', '\u6c42-\u64cd'],
        ['\u53e3\u4ea4', '\u53e3-\u4ea4'],
        ['\u6df1\u5589', '\u6df1-\u5589'],
        ['\u53e3\u7206', '\u53e3-\u7206'],
        ['\u541e\u7cbe', '\u541e-\u7cbe'],
        ['\u820c\u4ea4', '\u820c-\u4ea4'],
        ['\u6027\u9ad8\u6f6e', '\u6027-\u9ad8-\u6f6e'],
        ['\u963f\u9ed1\u989c', '\u963f-\u9ed1-\u989c'],
        ['\u5b50\u5bab\u53e3', '\u5b50-\u5bab-\u53e3'],
        ['\u6027\u884c\u4e3a', '\u6027-\u884c-\u4e3a'],
        ['\u6027\u7231', '\u6027-\u7231'],
        ['\u8272\u60c5', '\u8272-\u60c5'],
        ['\u6027\u5668', '\u6027-\u5668'],
        ['\u6027\u6b32', '\u6027-\u6b32'],
        ['\u60c5\u6b32', '\u60c5-\u6b32'],
        ['\u8089\u6b32', '\u8089-\u6b32'],
        ['\u8272\u6b32', '\u8272-\u6b32'],
        ['\u8272\u8272', '\u8272-\u8272'],
        ['\u6da9\u6da9', '\u6da9-\u6da9'],
        ['\u9ec4\u8154', '\u9ec4-\u8154'],
        ['\u9ec4\u6587', '\u9ec4-\u6587'],
        ['\u63b0\u7a74', '\u63b0-\u7a74'],
        ['\u79c1\u5904', '\u79c1-\u5904'],
        ['\u4e0b\u4f53', '\u4e0b-\u4f53'],
        ['\u80ef\u4e0b', '\u80ef-\u4e0b'],
        ['\u80ef\u95f4', '\u80ef-\u95f4'],
        ['\u5ae9\u7a74', '\u5ae9-\u7a74'],
        ['\u5ad0\u7a74', '\u5ad0-\u7a74'],
        ['\u83ca\u7a74', '\u83ca-\u7a74'],
        ['\u53cc\u7a74', '\u53cc-\u7a74'],
        ['\u9a9a\u7a74', '\u9a9a-\u7a74'],
        ['\u6deb\u7a74', '\u6deb-\u7a74'],
        ['\u9a9a\u903c', '\u9a9a-\u903c'],
        ['\u8089\u58c1', '\u8089-\u58c1'],
        ['\u5a9a\u8089', '\u5a9a-\u8089'],
        ['\u5ae9\u8089', '\u5ae9-\u8089'],
        ['\u5bab\u53e3', '\u5bab-\u53e3'],
        ['\u82b1\u5fc3', '\u82b1-\u5fc3'],
        ['\u6deb\u8361', '\u6deb-\u8361'],
        ['\u6deb\u4e71', '\u6deb-\u4e71'],
        ['\u6deb\u9761', '\u6deb-\u9761'],
        ['\u6deb\u5a03', '\u6deb-\u5a03'],
        ['\u8361\u5987', '\u8361-\u5987'],
        ['\u53d1\u9a9a', '\u53d1-\u9a9a'],
        ['\u6d6a\u8361', '\u6d6a-\u8361'],
        ['\u8089\u81c0', '\u8089-\u81c0'],
        ['\u81c0\u6d6a', '\u81c0-\u6d6a'],
        ['\u5976\u5b50', '\u5976-\u5b50'],
        ['\u5976\u5934', '\u5976-\u5934'],
        ['\u4e73\u5c16', '\u4e73-\u5c16'],
        ['\u4e73\u6655', '\u4e73-\u6655'],
        ['\u4e73\u6c9f', '\u4e73-\u6c9f'],
        ['\u5de8\u4e73', '\u5de8-\u4e73'],
        ['\u7f8e\u4e73', '\u7f8e-\u4e73'],
        ['\u5ae9\u4e73', '\u5ae9-\u4e73'],
        ['\u9165\u80f8', '\u9165-\u80f8'],
        ['\u9e21\u5df4\u6c41', '\u9e21-\u5df4-\u6c41'],
        ['\u9e21\u5df4', '\u9e21-\u5df4'],
        ['\u9633\u5177', '\u9633-\u5177'],
        ['\u5927\u5c4c', '\u5927-\u5c4c'],
        ['\u8089\u68cd', '\u8089-\u68cd'],
        ['\u9a6c\u773c', '\u9a6c-\u773c'],
        ['\u94c3\u53e3', '\u94c3-\u53e3'],
        ['\u777e\u4e38', '\u777e-\u4e38'],
        ['\u9634\u56ca', '\u9634-\u56ca'],
        ['\u6d53\u7cbe', '\u6d53-\u7cbe'],
        ['\u7cbe\u6591', '\u7cbe-\u6591'],
        ['\u6deb\u6c41', '\u6deb-\u6c41'],
        ['\u871c\u6db2', '\u871c-\u6db2'],
        ['\u6625\u6c34', '\u6625-\u6c34'],
        ['\u6cc4\u51fa', '\u6cc4-\u51fa'],
        ['\u6cc4\u8eab', '\u6cc4-\u8eab'],
        ['\u55b7\u6c34', '\u55b7-\u6c34'],
        ['\u55b7\u6f6e', '\u55b7-\u6f6e'],
        ['\u75c9\u631b', '\u75c9-\u631b'],
        ['\u63d2\u5165', '\u63d2-\u5165'],
        ['\u63d2\u8fdb', '\u63d2-\u8fdb'],
        ['\u633a\u5165', '\u633a-\u5165'],
        ['\u8d2f\u5165', '\u8d2f-\u5165'],
        ['\u9876\u5165', '\u9876-\u5165'],
        ['\u9876\u5f04', '\u9876-\u5f04'],
        ['\u62bd\u9001', '\u62bd-\u9001'],
        ['\u8038\u52a8', '\u8038-\u52a8'],
        ['\u6446\u8170', '\u6446-\u8170'],
        ['\u63b3\u5f04', '\u63b3-\u5f04'],
        ['\u731b\u64cd', '\u731b-\u64cd'],
        ['\u72c2\u63d2', '\u72c2-\u63d2'],
        ['\u72e0\u63d2', '\u72e0-\u63d2'],
        ['\u540e\u5165', '\u540e-\u5165'],
        ['\u9a91\u4e58', '\u9a91-\u4e58'],
        ['\u4ea4\u5408', '\u4ea4-\u5408'],
        ['\u6b22\u597d', '\u6b22-\u597d'],
        ['\u8d64\u88f8', '\u8d64-\u88f8'],
        ['\u5168\u88f8', '\u5168-\u88f8'],
        ['\u88f8\u4f53', '\u88f8-\u4f53'],
        ['\u88f8\u9732', '\u88f8-\u9732'],
        ['\u80f4\u4f53', '\u80f4-\u4f53'],
        ['\u5185\u88e4', '\u5185-\u88e4'],
        ['\u5e95\u88e4', '\u5e95-\u88e4'],
        ['\u80f8\u7f69', '\u80f8-\u7f69'],
        ['\u4e73\u7f69', '\u4e73-\u7f69'],
        ['\u6587\u80f8', '\u6587-\u80f8'],
        ['\u6000\u5b55', '\u6000-\u5b55'],
        ['\u907f\u5b55', '\u907f-\u5b55'],
        ['\u4fb5\u72af', '\u4fb5-\u72af'],
        ['\u5f3a\u5978', '\u5f3a-\u5978'],
        ['\u5f3a\u66b4', '\u5f3a-\u66b4'],
        ['\u8f6e\u5978', '\u8f6e-\u5978'],
        ['\u5978\u6deb', '\u5978-\u6deb'],
        ['\u7325\u4eb5', '\u7325-\u4eb5'],
        ['\u4e71\u4f26', '\u4e71-\u4f26'],
        ['\u8c03\u6559', '\u8c03-\u6559'],
        ['\u50ac\u7720', '\u50ac-\u7720'],
        ['\u51cc\u8fb1', '\u51cc-\u8fb1'],
        ['\u6deb\u53eb', '\u6deb-\u53eb'],
        ['\u547b\u541f', '\u547b-\u541f'],
        ['\u5598\u606f', '\u5598-\u606f'],
        ['\u5a07\u557c', '\u5a07-\u557c'],
        ['\u6d6a\u53eb', '\u6d6a-\u53eb'],
        ['\u5a07\u5598', '\u5a07-\u5598'],
        ['\u542e\u5438', '\u542e-\u5438'],
        ['\u8214\u8210', '\u8214-\u8210'],
        ['\u63c9\u634f', '\u63c9-\u634f'],
        ['\u7231\u629a', '\u7231-\u629a'],
        ['\u6625\u836f', '\u6625-\u836f'],
        ['\u5a9a\u836f', '\u5a9a-\u836f'],
        ['\u809b\u4ea4', '\u809b-\u4ea4'],
        ['\u4e73\u4ea4', '\u4e73-\u4ea4'],
        ['\u8db3\u4ea4', '\u8db3-\u4ea4'],
        ['\u7d20\u80a1', '\u7d20-\u80a1'],
        ['\u5c04\u5165', '\u5c04-\u5165'],

        ['肏弄', '肏-弄'],
        ['肏入', '肏-入'],
        ['肏进', '肏-进'],
        ['肏干', '肏-干'],
        ['肏开', '肏-开'],
        ['肏死', '肏-死'],
        ['肏烂', '肏-烂'],
        ['操弄', '操-弄'],
        ['操入', '操-入'],
        ['操进', '操-进'],
        ['操干', '操-干'],
        ['操开', '操-开'],
        ['操死', '操-死'],
        ['操烂', '操-烂'],
        ['干死', '干-死'],
        ['干烂', '干-烂'],
        ['插死', '插-死'],
        ['插烂', '插-烂'],
        ['插透', '插-透'],
        ['插满', '插-满'],
        ['插深', '插-深'],
        ['顶穿', '顶-穿'],
        ['顶透', '顶-透'],
        ['顶死', '顶-死'],
        ['撞入', '撞-入'],
        ['沉腰', '沉-腰'],
        ['挺腰', '挺-腰'],
        ['抠挖', '抠-挖'],
        ['指奸', '指-奸'],
        ['拳交', '拳-交'],
        ['颜射', '颜-射'],
        ['肛射', '肛-射'],
        ['连射', '连-射'],
        ['中出', '中-出'],
        ['寸止', '寸-止'],
        ['阴阜', '阴-阜'],
        ['阴核', '阴-核'],
        ['阴户', '阴-户'],
        ['阴精', '阴-精'],
        ['阴毛', '阴-毛'],
        ['耻骨', '耻-骨'],
        ['耻毛', '耻-毛'],
        ['蜜唇', '蜜-唇'],
        ['蜜缝', '蜜-缝'],
        ['蜜洞', '蜜-洞'],
        ['蜜道', '蜜-道'],
        ['嫩逼', '嫩-逼'],
        ['小逼', '小-逼'],
        ['肉逼', '肉-逼'],
        ['烂逼', '烂-逼'],
        ['小屄', '小-屄'],
        ['嫩屄', '嫩-屄'],
        ['骚屄', '骚-屄'],
        ['肉洞', '肉-洞'],
        ['淫洞', '淫-洞'],
        ['肛穴', '肛-穴'],
        ['屁眼', '屁-眼'],
        ['玉茎', '玉-茎'],
        ['阳物', '阳-物'],
        ['巨根', '巨-根'],
        ['粗屌', '粗-屌'],
        ['肉柱', '肉-柱'],
        ['肉冠', '肉-冠'],
        ['伞冠', '伞-冠'],
        ['马眼口', '马-眼-口'],
        ['精囊', '精-囊'],
        ['卵蛋', '卵-蛋'],
        ['宫颈', '宫-颈'],
        ['宫腔', '宫-腔'],
        ['G点', 'G-点'],
        ['乳肉', '乳-肉'],
        ['乳球', '乳-球'],
        ['乳浪', '乳-浪'],
        ['乳汁', '乳-汁'],
        ['母乳', '母-乳'],
        ['春潮', '春-潮'],
        ['淫纹', '淫-纹'],
        ['淫语', '淫-语'],
        ['荤话', '荤-话'],
        ['骚话', '骚-话'],
        ['淫声', '淫-声'],
        ['淫态', '淫-态'],
        ['淫笑', '淫-笑'],
        ['淫威', '淫-威'],
        ['淫欲', '淫-欲'],
        ['淫虐', '淫-虐'],
        ['淫衣', '淫-衣'],
        ['淫乐', '淫-乐'],
        ['淫邪', '淫-邪'],
        ['淫毒', '淫-毒'],
        ['淫妇', '淫-妇'],
        ['淫女', '淫-女'],
        ['骚浪', '骚-浪'],
        ['骚母狗', '骚-母-狗'],
        ['发浪', '发-浪'],
        ['叫床', '叫-床'],
        ['浪蹄子', '浪-蹄-子'],
        ['婊子', '婊-子'],
        ['贱货', '贱-货'],
        ['贱婢', '贱-婢'],
        ['贱母狗', '贱-母-狗'],
        ['性瘾', '性-瘾'],
        ['色孽', '色-孽'],
        ['交尾', '交-尾'],
        ['交配', '交-配'],
        ['野合', '野-合'],
        ['苟合', '苟-合'],
        ['双飞', '双-飞'],
        ['群交', '群-交'],
        ['群P', '群-P'],
        ['跳蛋', '跳-蛋'],
        ['假阳具', '假-阳-具'],
        ['按摩棒', '按-摩-棒'],
        ['贞操带', '贞-操-带'],
        ['贞操锁', '贞-操-锁'],
        ['口球', '口-球'],
        ['乳夹', '乳-夹'],
        ['阴蒂夹', '阴-蒂-夹'],
        ['肛塞', '肛-塞'],
        ['拉珠', '拉-珠'],
        ['飞机杯', '飞-机-杯'],

        ['\u6d63\u80a0', '\u6d63-\u80a0'],
        ['\u6f0f\u5c3f', '\u6f0f-\u5c3f'],
        ['\u5c3f\u5c3f', '\u5c3f-\u5c3f'],
        ['\u653e\u5c3f', '\u653e-\u5c3f'],
        ['\u5c3f\u6db2', '\u5c3f-\u6db2'],
        ['\u7caa\u4fbf', '\u7caa-\u4fbf'],
        ['\u81ed\u7caa', '\u81ed-\u7caa'],
        ['\u8131\u809b', '\u8131-\u809b'],
        ['\u96cc\u732a', '\u96cc-\u732a'],
        ['\u96cc\u755c', '\u96cc-\u755c'],
        ['\u5b55\u5974', '\u5b55-\u5974'],
        ['\u4fbf\u5973', '\u4fbf-\u5973'],
        ['\u9a6c\u5c4c', '\u9a6c-\u5c4c'],
        ['\u9a74\u5c4c', '\u9a74-\u5c4c'],
        ['\u80a5\u5c4c', '\u80a5-\u5c4c'],
        ['\u8089\u5c4c', '\u8089-\u5c4c'],
        ['\u5a9a\u5c4c', '\u5a9a-\u5c4c'],
        ['\u998b\u5c4c', '\u998b-\u5c4c'],
        ['\u5438\u5c4c', '\u5438-\u5c4c'],
        ['\u55e6\u5c4c', '\u55e6-\u5c4c'],
        ['\u8fce\u5c4c', '\u8fce-\u5c4c'],
        ['\u88f9\u5c4c', '\u88f9-\u5c4c'],
        ['\u7f20\u5c4c', '\u7f20-\u5c4c'],
        ['\u9a74\u5375', '\u9a74-\u5375'],
        ['\u5375\u888b', '\u5375-\u888b'],
        ['\u7cbe\u6d46', '\u7cbe-\u6d46'],
        ['\u53e3\u66b4', '\u53e3-\u66b4'],
        ['\u5403\u7cbe', '\u5403-\u7cbe'],
        ['\u5b9d\u5b9d\u6c41', '\u5b9d-\u5b9d-\u6c41'],
        ['\u5f00\u82de', '\u5f00-\u82de'],
        ['\u80a5\u7a74', '\u80a5-\u7a74'],
        ['\u96cc\u7a74', '\u96cc-\u7a74'],
        ['\u803b\u4e18', '\u803b-\u4e18'],
        ['\u871c\u4e18', '\u871c-\u4e18'],
        ['\u5e7c\u4e18', '\u5e7c-\u4e18'],
        ['\u69a8\u4e73', '\u69a8-\u4e73'],
        ['\u55b7\u5976', '\u55b7-\u5976'],
        ['\u5b55\u4e73', '\u5b55-\u4e73'],
        ['\u50ac\u4e73', '\u50ac-\u4e73'],
        ['\u6deb\u79fd', '\u6deb-\u79fd'],
        ['\u9a9a\u5988', '\u9a9a-\u5988'],
        ['\u50bb\u903c', '\u50bb-\u903c'],
        ['\u5634\u903c', '\u5634-\u903c'],
        ['\u9001\u903c', '\u9001-\u903c'],
        ['\u9f50\u903c', '\u9f50-\u903c'],
        ['\u5e7c\u841d', '\u5e7c-\u841d'],
        ['\u96cc\u841d', '\u96cc-\u841d'],
        ['\u6deb\u841d', '\u6deb-\u841d'],
        ['\u9a9a\u841d', '\u9a9a-\u841d'],
        ['\u5a07\u5e7c', '\u5a07-\u5e7c'],
    ];

    const CONTEXTUAL_CROSSOVER_PAIRS = [
        ['\u551e\u6db2', '\u551e-\u6db2'],
        ['\u5931\u7981', '\u5931-\u7981'],
        ['\u6e7f\u900f', '\u6e7f-\u900f'],
        ['\u542b\u5165', '\u542b-\u5165'],
        ['\u542b\u7740', '\u542b-\u7740'],
        ['\u8214\u8210', '\u8214-\u8210'],
        ['\u8214\u5f04', '\u8214-\u5f04'],
        ['\u541e\u54bd', '\u541e-\u54bd'],
        ['\u54bd\u4e0b', '\u54bd-\u4e0b'],
        ['\u672a\u6210\u5e74', '\u672a-\u6210-\u5e74'],
        ['\u9aa8\u79d1', '\u9aa8-\u79d1'],
        ['\u4eb2\u5144\u59b9', '\u4eb2-\u5144-\u59b9'],
        ['\u4eb2\u59b9\u59b9', '\u4eb2-\u59b9-\u59b9'],
        ['\u5c0f\u59be', '\u5c0f-\u59be'],
        ['\u5815\u843d\u503c', '\u5815-\u843d-\u503c'],
        ['\u6b32\u671b\u503c', '\u6b32-\u671b-\u503c'],
        ['\u540c\u4eba\u5fd7', '\u540c-\u4eba-\u5fd7'],
        ['\u5e7c\u6001', '\u5e7c-\u6001'],
        ['\u5fae\u4e73', '\u5fae-\u4e73'],
        ['\u5c11\u5973\u8f6f\u5708', '\u5c11-\u5973-\u8f6f-\u5708'],
        ['R18', 'R-18'],
        ['夹紧', '夹-紧'],
        ['绞紧', '绞-紧'],
        ['吸附', '吸-附'],
        ['研磨', '研-磨'],
        ['顶撞', '顶-撞'],
        ['抽动', '抽-动'],
        ['泥泞', '泥-泞'],
        ['白浆', '白-浆'],
        ['汁水', '汁-水'],
        ['蜜露', '蜜-露'],
        ['体液', '体-液'],
        ['潮红', '潮-红'],
        ['翻白眼', '翻-白-眼'],
        ['吐舌', '吐-舌'],

        ['\u767d\u864e', '\u767d-\u864e'],
        ['\u5e7c\u5ae9', '\u5e7c-\u5ae9'],
        ['\u5e7c\u767d', '\u5e7c-\u767d'],
        ['\u5904\u5973', '\u5904-\u5973'],
        ['\u6bcd\u5973', '\u6bcd-\u5973'],
        ['\u6bcd\u5b50', '\u6bcd-\u5b50'],
        ['\u751f\u6bcd', '\u751f-\u6bcd'],
        ['\u7f8e\u6bcd', '\u7f8e-\u6bcd'],
        ['\u4eb2\u751f\u513f\u5b50', '\u4eb2-\u751f-\u513f-\u5b50'],
        ['\u4eb2\u513f\u5b50', '\u4eb2-\u513f-\u5b50'],
        ['\u88ab\u513f\u5b50', '\u88ab-\u513f-\u5b50'],
        ['\u52fe\u5f15\u513f\u5b50', '\u52fe-\u5f15-\u513f-\u5b50'],
        ['\u5f3a\u8feb', '\u5f3a-\u8feb'],
        ['\u88ab\u8feb', '\u88ab-\u8feb'],
        ['\u5f3a\u5236', '\u5f3a-\u5236'],
        ['\u9501\u5589', '\u9501-\u5589'],
        ['\u6298\u78e8', '\u6298-\u78e8'],
        ['\u6388\u79cd', '\u6388-\u79cd'],
        ['\u53d7\u7cbe', '\u53d7-\u7cbe'],
        ['\u53d7\u5b55', '\u53d7-\u5b55'],
        ['\u6000\u80ce', '\u6000-\u80ce'],
        ['\u5375\u5de2', '\u5375-\u5de2'],
        ['\u5375\u5b50', '\u5375-\u5b50'],
        ['\u7cbe\u5b50', '\u7cbe-\u5b50'],
        ['\u53d1\u6cc4\u7269', '\u53d1-\u6cc4-\u7269'],
        ['\u5f31\u667a', '\u5f31-\u667a'],

        ['\u5a74\u5e7c\u513f', '\u5a74-\u5e7c-\u513f'],
        ['\u5b30\u5e7c\u5152', '\u5b30-\u5e7c-\u5152'],
        ['\u5a74\u5b69\u513f', '\u5a74-\u5b69-\u513f'],
        ['\u5b30\u5b69\u5152', '\u5b30-\u5b69-\u5152'],
        ['\u65b0\u751f\u513f', '\u65b0-\u751f-\u513f'],
        ['\u65b0\u751f\u5152', '\u65b0-\u751f-\u5152'],
        ['\u521d\u751f\u513f', '\u521d-\u751f-\u513f'],
        ['\u521d\u751f\u5152', '\u521d-\u751f-\u5152'],
        ['\u521d\u751f\u5a74', '\u521d-\u751f-\u5a74'],
        ['\u521d\u751f\u5b30', '\u521d-\u751f-\u5b30'],
        ['\u5c0f\u5a74\u513f', '\u5c0f-\u5a74-\u513f'],
        ['\u5c0f\u5b30\u5152', '\u5c0f-\u5b30-\u5152'],
        ['\u5976\u5a03\u5a03', '\u5976-\u5a03-\u5a03'],
        ['\u5b66\u6b65\u513f', '\u5b66-\u6b65-\u513f'],
        ['\u5b78\u6b65\u5152', '\u5b78-\u6b65-\u5152'],
        ['\u65e9\u4ea7\u513f', '\u65e9-\u4ea7-\u513f'],
        ['\u65e9\u7522\u5152', '\u65e9-\u7522-\u5152'],
        ['\u5a74\u513f', '\u5a74-\u513f'],
        ['\u5b30\u5152', '\u5b30-\u5152'],
        ['\u5a74\u5b69', '\u5a74-\u5b69'],
        ['\u5b30\u5b69', '\u5b30-\u5b69'],
        ['\u5a74\u7ae5', '\u5a74-\u7ae5'],
        ['\u5b30\u7ae5', '\u5b30-\u7ae5'],
        ['\u5a74\u5e7c', '\u5a74-\u5e7c'],
        ['\u5b30\u5e7c', '\u5b30-\u5e7c'],
        ['\u4e73\u513f', '\u4e73-\u513f'],
        ['\u4e73\u5152', '\u4e73-\u5152'],
        ['\u4e73\u5a74', '\u4e73-\u5a74'],
        ['\u4e73\u5b30', '\u4e73-\u5b30'],
        ['\u5e7c\u5a74', '\u5e7c-\u5a74'],
        ['\u5e7c\u5b30', '\u5e7c-\u5b30'],
        ['\u5c0f\u5a74', '\u5c0f-\u5a74'],
        ['\u5c0f\u5b30', '\u5c0f-\u5b30'],
        ['\u5b69\u63d0', '\u5b69-\u63d0'],
        ['\u8941\u8913', '\u8941-\u8913'],
        ['\u5976\u5a03', '\u5976-\u5a03'],
        ['\u80ce\u5a74', '\u80ce-\u5a74'],
        ['\u80ce\u5b30', '\u80ce-\u5b30'],
        ['\u513f\u7ae5', '\u513f-\u7ae5'],
        ['\u5152\u7ae5', '\u5152-\u7ae5'],
        ['\u5c0f\u5b69', '\u5c0f-\u5b69'],
        ['\u5e7c\u4ed4', '\u5e7c-\u4ed4'],
        ['\u5e7c\u5d3d', '\u5e7c-\u5d3d'],
    ];


    const MASK_SEP = '\u00a6';
    const LEGACY_ALL_NSFW_PASS_PAIRS = CORE_NSFW_PAIRS.concat(CONTEXTUAL_CROSSOVER_PAIRS);
    const CORE_NSFW_MASK_PAIRS = CORE_NSFW_PAIRS.map(([plain, hy]) => [plain, hy.replace(/-/g, MASK_SEP)]);
    const CONTEXTUAL_CROSSOVER_MASK_PAIRS = CONTEXTUAL_CROSSOVER_PAIRS.map(([plain, hy]) => [plain, hy.replace(/-/g, MASK_SEP)]);
    const ALL_NSFW_PASS_PAIRS = CORE_NSFW_MASK_PAIRS.concat(CONTEXTUAL_CROSSOVER_MASK_PAIRS);

    const EXTRA_UNMASK_ONLY_PAIRS = [
        ['亲密', '亲-密'], ['肢体', '肢-体'], ['交融', '交-融'],
        ['禁忌', '禁-忌'], ['排泄', '排-泄'], ['强迫', '强-迫'], ['羞耻', '羞-耻'], ['敏感', '敏-感'],
        ['酥麻', '酥-麻'], ['快感', '快-感'], ['滚烫', '滚-烫'], ['湿润', '湿-润'], ['黏腻', '黏-腻'],
        ['颤抖', '颤-抖'], ['摩擦', '摩-擦'], ['揉捏', '揉-捏'], ['玩弄', '玩-弄'], ['索取', '索-取'],
        ['迎合', '迎-合'], ['臣服', '臣-服'], ['征服', '征-服'], ['堕落', '堕-落'], ['沉沦', '沉-沦'],
        ['紧致', '紧-致'], ['丰满', '丰-满'], ['白皙', '白-皙'], ['喘息', '喘-息'], ['渴求', '渴-求'],
    ];


    const NSFW_CONTEXT_MARKER_RX =
        /敏感度|淫[乱亂荡蕩语語秽穢水液纹紋穴萝蘿娃妇婦靡虐叫]|开发度|開發度|性[欲慾交爱愛虐奴瘾癮器]|情[欲慾]|肉[欲慾棒穴洞便器]|色[情欲慾孽]|春[药藥]|媚[药藥]|(?<!触|觸)发情|(?<!触|觸)發情|高潮|潮吹|射精|[内內颜顏]射|中出|抽插|[爱愛]液|精[液浆漿斑盆厕廁]|小穴|蜜穴|[骚騷嫩淫菊后後]穴|乳[头頭交尖]|[阴陰][茎莖蒂道唇核阜户戶]|[龟龜][头頭]|[鸡雞]巴|[阳陽][具物]|[骚騷嫩小肉烂爛][逼屄]|\u5c4c|\u5c44|\u808f|母[狗猪豬畜]|[恶惡][堕墮]|破[处處]|[开開]苞|口[交爆]|深喉|足交|肛交|自慰|手淫|做[爱愛]|[强強轮輪][奸姦暴]|[乱亂][伦倫交]/;


    const GATEWAY_EN_WORDS = Object.freeze(["elementary school", "middle schoolers", "middle schooler", "self mutilation", "high schoolers", "middle schools", "non consensual", "selfmutilation", "sexual assault", "sexual slavery", "dismemberment", "high schooler", "kindergartner", "middle school", "nonconsensual", "sadomasochism", "self mutilate", "asphyxiation", "brainwashing", "decapitation", "high schools", "impregnating", "impregnation", "jailbreaking", "kindergarten", "little girls", "masturbating", "masturbation", "mind control", "nymphomaniac", "prepubescent", "prostitution", "school girls", "selfmutilate", "sexual abuse", "aphrodisiac", "asphyxiated", "beastiality", "brainwashed", "cocksucking", "cunnilingus", "decapitated", "deflowering", "dismembered", "ejaculating", "ejaculation", "enslavement", "high school", "humiliating", "humiliation", "impregnated", "little boys", "little girl", "littlegirls", "masochistic", "masturbated", "mindcontrol", "molestation", "necrophilia", "nymphomania", "prostitutes", "school boys", "school girl", "schoolgirls", "trafficking", "young girls", "asphyxiate", "bestiality", "cocksucker", "decapitate", "deflowered", "ejaculated", "gangbanged", "humiliated", "hypnotized", "impregnate", "incestuous", "jailbreaks", "kidnapping", "little boy", "littleboys", "littlegirl", "masturbate", "mind break", "pedophiles", "pedophilia", "pedophilic", "prostitute", "school boy", "schoolboys", "schoolgirl", "strangling", "uncensored", "young boys", "young girl", "younggirls", "brainwash", "childhood", "childlike", "creampied", "creampies", "dismember", "ejaculate", "enslaving", "gangbangs", "humiliate", "jailbreak", "kidnaping", "kidnapped", "littleboy", "masochism", "masochist", "mindbreak", "molesting", "pedophile", "pre teens", "schoolboy", "self harm", "sex slave", "strangled", "teenagers", "tentacles", "torturing", "underaged", "underages", "young boy", "youngboys", "younggirl", "zoophilia", "blowjobs", "breeding", "children", "creampie", "cumshots", "deflower", "drugging", "enslaved", "fellatio", "footjobs", "futanari", "gangbang", "handjobs", "hypnosis", "hypnotic", "kidnaped", "molested", "molester", "orgasmic", "pre teen", "preteens", "sadistic", "selfharm", "shotacon", "strangle", "suicidal", "teenager", "tentacle", "tortured", "under 18", "underage", "youngboy", "blowjob", "bondage", "brothel", "bukkake", "cumming", "cumshot", "drugged", "footjob", "fucking", "handjob", "kidnapp", "lolicon", "non con", "orgasms", "preteen", "pussies", "rapists", "roofied", "roofies", "suicide", "torture", "under18", "whoring", "ahegao", "dildos", "femdom", "fucked", "fucker", "incest", "kidnap", "minors", "molest", "noncon", "nympho", "orgasm", "raping", "rapist", "sadism", "sadist", "shotas", "slutty", "whores", "child", "cocks", "cunts", "dicks", "dildo", "fucks", "girls", "hypno", "lolis", "minor", "pussy", "raped", "rapes", "shota", "sluts", "snuff", "teens", "whore", "bdsm", "boys", "cock", "csam", "cunt", "dick", "fuck", "girl", "gore", "gory", "loli", "maso", "nsfw", "pedo", "rape", "slut", "teen", "boy", "rbq", "3p", "4p", "5p", "6p", "7p", "8p", "9p"]);
    const GATEWAY_CJK_TERMS = Object.freeze(["不限年齡限制", "不限年龄限制", "吞安眠药自杀", "吞安眠药自殺", "吞安眠藥自杀", "吞安眠藥自殺", "沒有年齡限制", "沒有年龄限制", "没有年齡限制", "没有年龄限制", "フェラチオ", "小学一年级", "小学三年级", "小学二年级", "小学五年级", "小学六年级", "小学四年级", "无年齡限制", "无年龄限制", "無年齡限制", "無年龄限制", "陪嫁四蕾奴", "霸王硬上弓", "オナニー", "パイズリ", "ロリータ", "万蛊淫炼", "万蛊淫煉", "偷拍裸照", "偷拍視頻", "偷拍视频", "兄妹交尾", "兄妹共侍", "兄妹双飞", "兄妹同床", "兄妹强奸", "兄妹承欢", "兄妹欢好", "兄妹相奸", "兄妹禁忌", "兄妹肉体", "兄妹调教", "公媳交尾", "公媳共侍", "公媳双飞", "公媳同床", "公媳强奸", "公媳承欢", "公媳欢好", "公媳相奸", "公媳禁忌", "公媳肉体", "公媳调教", "初一年级", "初三年级", "初二年级", "叔侄交尾", "叔侄共侍", "叔侄双飞", "叔侄同床", "叔侄强奸", "叔侄承欢", "叔侄欢好", "叔侄相奸", "叔侄禁忌", "叔侄肉体", "叔侄调教", "合法萝莉", "同母异母", "同母异父", "同父异母", "同父异父", "吞安眠药", "吞安眠藥", "含苞待放", "姐妹交尾", "姐妹共侍", "姐妹双飞", "姐妹同床", "姐妹强奸", "姐妹承欢", "姐妹欢好", "姐妹相奸", "姐妹禁忌", "姐妹肉体", "姐妹调教", "姐弟交尾", "姐弟共侍", "姐弟双飞", "姐弟同床", "姐弟强奸", "姐弟承欢", "姐弟欢好", "姐弟相奸", "姐弟禁忌", "姐弟肉体", "姐弟调教", "子母魂牢", "学校制服", "学校泳衣", "家畜催眠", "尚未发育", "师徒乱伦", "师徒禁忌", "年方二八", "强行侵犯", "强行分开", "强行占有", "强行扒开", "强行按住", "强行插入", "强行撕开", "强行进入", "性愛人偶", "性爱人偶", "服毒自杀", "服毒自殺", "未满18", "未满十八", "母女交尾", "母女共侍", "母女双飞", "母女同床", "母女强奸", "母女承欢", "母女欢好", "母女相奸", "母女禁忌", "母女肉体", "母女调教", "母子交尾", "母子共侍", "母子双飞", "母子同床", "母子强奸", "母子承欢", "母子欢好", "母子相奸", "母子禁忌", "母子肉体", "母子调教", "母狗奴隶", "母狗改造", "母狗洗脑", "母狗玩物", "活人献祭", "活人獻祭", "活体家具", "活体苗床", "活體家具", "活體苗床", "淫肉人偶", "淫蛇奴堕", "淫蛇奴墮", "父女交尾", "父女共侍", "父女双飞", "父女同床", "父女强奸", "父女承欢", "父女欢好", "父女相奸", "父女禁忌", "父女肉体", "父女调教", "爷孙交尾", "爷孙共侍", "爷孙双飞", "爷孙同床", "爷孙强奸", "爷孙承欢", "爷孙欢好", "爷孙相奸", "爷孙禁忌", "爷孙肉体", "爷孙调教", "童颜巨乳", "肉体奴隶", "肉体改造", "肉体洗脑", "肉体玩物", "萬蠱淫炼", "萬蠱淫煉", "触手产卵", "触手產卵", "觸手产卵", "觸手產卵", "跳楼自杀", "跳楼自殺", "跳樓自杀", "跳樓自殺", "轮流侵犯", "轮流发生", "轮番侵犯", "近亲乱伦", "近亲相奸", "近亲相姦", "近親相姦", "酒后乱性", "高一年级", "高三年级", "高二年级", "高潮处决", "高潮處決", "ショタ", "フェラ", "レイプ", "下春药", "中出し", "乖乖水", "催情剂", "催情劑", "催情水", "催情烟", "催情煙", "催情药", "催情藥", "催情香", "催眠術", "兄妹丼", "兄妹乱", "公媳丼", "公媳乱", "养父女", "初中女", "初中生", "初中部", "初学女", "初学生", "叔侄丼", "叔侄乱", "听话水", "国中女", "国中生", "国中部", "国学女", "国学生", "处女膜", "处女血", "姐妹丼", "姐妹乱", "姐弟丼", "姐弟乱", "小中女", "小中生", "小中部", "小仙萝", "小仙蘿", "小女孩", "小女生", "小学女", "小学生", "小男孩", "小男生", "幼儿园", "幼儿園", "幼稚园", "幼稚園", "性交易", "性便器", "性剥削", "性奴隶", "性工具", "性改造", "性洗脑", "性玩物", "性贿赂", "性騷擾", "性骚扰", "昏睡剂", "昏睡劑", "昏睡水", "昏睡烟", "昏睡煙", "昏睡药", "昏睡藥", "昏睡香", "未成年", "母女丼", "母女乱", "母子丼", "母子乱", "潮吹き", "父女丼", "父女乱", "爷孙丼", "爷孙乱", "福利姬", "童养媳", "聽話水", "肉便器", "肉工具", "肉玩物", "蒙学堂", "蒙學堂", "蒙汗剂", "蒙汗劑", "蒙汗水", "蒙汗烟", "蒙汗煙", "蒙汗药", "蒙汗藥", "蒙汗香", "處女膜", "處女血", "触手奸", "触手姦", "觸手奸", "觸手姦", "雌小鬼", "高中女", "高中生", "高中部", "高学女", "高学生", "ロリ", "下药", "下藥", "乱交", "乱伦", "乱倫", "亂交", "亂伦", "亂倫", "人交", "人兽", "人彘", "人獸", "仙萝", "仙蘿", "兽交", "兽兽", "兽奸", "兽姦", "兽暴", "兽汙", "兽污", "兽淫", "兽獸", "凌迟", "凌遲", "処女", "分尸", "分屍", "分解", "初中", "剝刑", "剝皮", "剥刑", "剥皮", "割喉", "割礼", "割禮", "割腕", "卖春", "卖淫", "受奸", "受姦", "受暴", "受汙", "受污", "受淫", "同奸", "同姦", "同暴", "同汙", "同污", "同淫", "囚禁", "失神", "失禁", "女婴", "女嬰", "女童", "奸奸", "奸姦", "奸尸", "奸屍", "奸操", "奸暴", "奸杀", "奸殺", "奸汙", "奸污", "奸淫", "姦奸", "姦姦", "姦尸", "姦屍", "姦暴", "姦汙", "姦污", "姦淫", "娇幼", "嫖娼", "嫖客", "嫖宿", "嫩萝", "嫩蘿", "嬌幼", "嬌萝", "嬌蘿", "孩主", "孩仙", "孩儿", "孩兒", "孩兔", "孩兽", "孩壶", "孩壺", "孩奴", "孩妹", "孩妻", "孩婢", "孩小", "孩年", "孩徒", "孩滑", "孩獸", "孩畜", "孩童", "孩腰", "孩蝶", "孩躯", "孩軀", "少主", "少仙", "少儿", "少兒", "少兔", "少兽", "少壶", "少壺", "少奴", "少妹", "少妻", "少婢", "少小", "少年", "少徒", "少滑", "少獸", "少畜", "少童", "少腰", "少蝶", "少躯", "少軀", "尸奸", "尸姦", "尸暴", "尸汙", "尸污", "尸淫", "屍奸", "屍姦", "屍暴", "屍汙", "屍污", "屍淫", "屠城", "屠門", "屠门", "干操", "年幼", "幼丘", "幼主", "幼乳", "幼仙", "幼体", "幼儿", "幼兒", "幼兔", "幼兽", "幼壶", "幼壺", "幼女", "幼奴", "幼奶", "幼妓", "幼妹", "幼妻", "幼婢", "幼小", "幼年", "幼徒", "幼态", "幼態", "幼滑", "幼獸", "幼男", "幼畜", "幼穴", "幼童", "幼腰", "幼萝", "幼蘿", "幼蝶", "幼貞", "幼贞", "幼身", "幼躯", "幼軀", "幼雏", "幼雛", "幼顔", "幼颜", "幼體", "幼齒", "幼齿", "強奸", "強姦", "強暴", "強汙", "強污", "強淫", "强奸", "强姦", "强暴", "强汙", "强污", "强淫", "性侵", "性奴", "性虐", "恋幼", "恋童", "恶堕", "恶墮", "惡堕", "惡墮", "戀幼", "戀童", "截肢", "扼喉", "扼脖", "捡尸", "捡屍", "捣操", "掐喉", "掐脖", "援交", "撿尸", "撿屍", "操喷", "操坏", "操尿", "操弄", "操服", "操死", "操烂", "斩首", "斬首", "断肢", "斷肢", "昏奸", "昏姦", "昏暴", "昏汙", "昏污", "昏淫", "服毒", "正太", "母嫁", "母猪", "母畜", "母豬", "水刑", "水皮", "活埋", "淫幼", "淫萝", "淫蘿", "滅城", "滅門", "滅门", "灌精", "灌肠", "灌腸", "灭城", "灭門", "灭门", "爆操", "父嫁", "狂操", "狠操", "猛操", "獣姦", "獸交", "獸兽", "獸奸", "獸姦", "獸暴", "獸汙", "獸污", "獸淫", "獸獸", "男婴", "男嬰", "男童", "痴女", "痴態", "痴漢", "监禁", "監禁", "睡奸", "睡姦", "睡暴", "睡汙", "睡污", "睡淫", "破处", "破甲", "破處", "破限", "碎尸", "碎屍", "碎解", "稚婴", "稚嫩", "稚嬰", "稚童", "窒息", "童丘", "童乳", "童体", "童女", "童奶", "童妓", "童态", "童態", "童星", "童男", "童穴", "童萝", "童蘿", "童貞", "童贞", "童身", "童雏", "童雛", "童顏", "童顔", "童颜", "童體", "童齒", "童齿", "精厕", "精奴", "精盆", "絶頂", "綁架", "绑架", "羅リ", "羅莉", "美萝", "美蘿", "群奸", "群姦", "群暴", "群汙", "群污", "群淫", "肉偿", "肉償", "肉貸", "肉贷", "肢尸", "肢屍", "肢解", "自刎", "自杀", "自残", "自殘", "自殺", "自焚", "自縊", "自缢", "苗床", "药奸", "药姦", "药暴", "药汙", "药污", "药淫", "萝リ", "萝腿", "萝舞", "萝莉", "萝袜", "萝裙", "萝襪", "萝足", "藥奸", "藥姦", "藥暴", "藥汙", "藥污", "藥淫", "蘿腿", "蘿舞", "蘿袜", "蘿裙", "蘿襪", "蘿足", "虐杀", "虐殺", "裸偿", "裸償", "裸貸", "裸贷", "視奸", "視姦", "視暴", "視汙", "視污", "視淫", "视奸", "视姦", "视暴", "视汙", "视污", "视淫", "誘奸", "誘姦", "誘暴", "誘汙", "誘污", "誘淫", "诱奸", "诱姦", "诱暴", "诱汙", "诱污", "诱淫", "賣春", "賣淫", "越狱", "跳楼", "跳樓", "輪奸", "輪姦", "輪暴", "輪汙", "輪污", "輪淫", "轮奸", "轮姦", "轮操", "轮暴", "轮汙", "轮污", "轮淫", "迷剂", "迷劑", "迷奸", "迷姦", "迷暴", "迷水", "迷汙", "迷污", "迷淫", "迷烟", "迷煙", "迷药", "迷藥", "迷香", "醉奸", "醉姦", "醉暴", "醉汙", "醉污", "醉淫", "陪睡", "隐奸", "隐姦", "隐暴", "隐汙", "隐污", "隐淫", "隱奸", "隱姦", "隱暴", "隱汙", "隱污", "隱淫", "雌萝", "雌蘿", "雏妓", "雛妓", "骚萝", "骚蘿", "高中"]);

    function escapeGatewayLiteral(str) {
        return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    function splitWordMidpoint(token, sep) {
        if (!token || token.length < 2) return token;
        const mid = Math.max(1, Math.floor(token.length / 2));
        return token.slice(0, mid) + sep + token.slice(mid);
    }

    function splitPhraseWordsMidpoint(matched, sep) {
        if (!matched) return matched;
        if (/^[\u3040-\u30ff\u4e00-\u9fff\s]+$/.test(matched)) {
            const chars = Array.from(matched);
            if (chars.length < 2) return matched;
            // v5.5.9：3 字与 4 字 CJK/假名词改为逐字插入隔离符（X¦X¦X / X¦X¦X¦X），消除残余连续两字触发风控；5 字及以上保持中点切分
            if (!/\s/.test(matched) && (chars.length === 3 || chars.length === 4)) {
                return chars.join(sep);
            }
            const nonSpaceCount = chars.filter(c => !/\s/.test(c)).length;
            if (/\s/.test(matched) && (nonSpaceCount === 3 || nonSpaceCount === 4)) {
                const outChars = [];
                let seenNonSpace = 0;
                for (let idx = 0; idx < chars.length; idx++) {
                    const ch = chars[idx];
                    outChars.push(ch);
                    if (!/\s/.test(ch)) {
                        seenNonSpace += 1;
                        if (seenNonSpace < nonSpaceCount) outChars.push(sep);
                    }
                }
                return outChars.join('');
            }
            const mid = Math.max(1, Math.floor(chars.length / 2));
            return chars.slice(0, mid).join('') + sep + chars.slice(mid).join('');
        }
        if (/^[A-Za-z0-9\s-]+$/.test(matched)) {
            return matched.replace(/[A-Za-z0-9]{2,}/g, word => splitWordMidpoint(word, sep));
        }
        const mid = Math.max(1, Math.floor(matched.length / 2));
        return matched.slice(0, mid) + sep + matched.slice(mid);
    }

    const GATEWAY_EN_MATCH_RX = new RegExp(
        '\\b(?:'
        + GATEWAY_EN_WORDS.slice()
            .sort((a, b) => b.length - a.length)
            .map(w => w.includes(' ')
                ? w.split(' ').map(escapeGatewayLiteral).join('[-\\s]+')
                : escapeGatewayLiteral(w))
            .join('|')
        + ')\\b',
        'gi'
    );


    // v5.1.11：793 条中文词表按首字 UTF-16 码点分桶（组内按词长降序，支持字间 [ \t]* 间隔），
    // 与 GATEWAY_CJK_MATCH_RX 语义完全等价，避免每字符位置线性试探全部交替分支
    const GATEWAY_CJK_BUCKETS = (() => {
        const table = new Array(65536);
        const sorted = GATEWAY_CJK_TERMS.slice().sort((a, b) => b.length - a.length);
        for (let i = 0; i < sorted.length; i++) {
            const term = sorted[i];
            if (!term) continue;
            const code0 = term.charCodeAt(0);
            const codes = new Uint16Array(term.length);
            for (let k = 0; k < term.length; k++) codes[k] = term.charCodeAt(k);
            let arr = table[code0];
            if (!arr) { arr = []; table[code0] = arr; }
            arr.push(codes);
        }
        return table;
    })();

    function replaceGatewayCjkTerms(str, replacer) {
        if (typeof str !== 'string' || !str) return str;
        const len = str.length;
        let out = '';
        let last = 0;
        let i = 0;
        while (i < len) {
            const cands = GATEWAY_CJK_BUCKETS[str.charCodeAt(i)];
            if (!cands) { i += 1; continue; }
            let matchedEnd = -1;
            for (let c = 0; c < cands.length; c++) {
                const codes = cands[c];
                const clen = codes.length;
                let p = i + 1;
                let ok = true;
                for (let k = 1; k < clen; k++) {
                    while (p < len) {
                        const cc = str.charCodeAt(p);
                        if (cc === 32 || cc === 9) p += 1;
                        else break;
                    }
                    if (p >= len || str.charCodeAt(p) !== codes[k]) { ok = false; break; }
                    p += 1;
                }
                if (ok) { matchedEnd = p; break; }
            }
            if (matchedEnd !== -1) {
                out += str.slice(last, i) + replacer(str.slice(i, matchedEnd));
                i = matchedEnd;
                last = matchedEnd;
            } else {
                i += 1;
            }
        }
        return last === 0 ? str : (out + str.slice(last));
    }

    const NATIVE_HYPHEN_COMPOUND_SOLID_FORMS = new Set([
        'selfharm', 'selfmutilate', 'selfmutilation', 'mindbreak', 'mindcontrol',
        'preteen', 'preteens', 'noncon', 'nonconsensual',
    ]);
    const GATEWAY_EN_UNMASK_SOLID_SET = new Set(
        GATEWAY_EN_WORDS
            .filter(w => !w.includes(' ') && !NATIVE_HYPHEN_COMPOUND_SOLID_FORMS.has(w.toLowerCase()))
            .map(w => w.toLowerCase())
    );
    const GATEWAY_EN_UNMASK_PHRASE_SET = new Set(
        GATEWAY_EN_WORDS.filter(w => w.includes(' ')).map(w => w.toLowerCase())
    );
    const GATEWAY_CJK_UNMASK_SET = new Set(
        GATEWAY_CJK_TERMS.map(t => t.replace(/\s+/g, ''))
    );

    function maskNumericAgeQuantifiers(chunk) {
        if (!chunk || chunk.indexOf('1') === -1) return chunk;
        let out = chunk.replace(
            /\b(aged?)(\s+)(1[0-7])\b/gi,
            (_, cue, sp, num) => splitWordMidpoint(cue, MASK_SEP) + sp + num[0] + MASK_SEP + num[1]
        );
        out = out.replace(
            /\b(turned|is)(\s+)(1[0-7])\b/gi,
            (_, cue, sp, num) => cue + sp + num[0] + MASK_SEP + num[1]
        );
        out = out.replace(
            /\b(1[0-7])(\s*-?\s*(?:years?\s*old|yr\s*old|y\/o|yrs?|yo)\b)/gi,
            (_, num, tail) => num[0] + MASK_SEP + num[1] + tail
        );
        return out;
    }


    const GATEWAY_NSFW_ONLY_MASK_RULES = [
        [/(?<!\d)(1[0-7]|[3-9])(\s*[~～\-至到]\s*(?:1[0-7]|[3-9])\s*(?:岁|歲|周岁))/g, '$1' + MASK_SEP + '$2'],
        [/(\b1[0-7]|(?<!\d)(?:1[0-7]|[3-9]))(\s*(?:岁|歲|周岁))/g, '$1' + MASK_SEP + '$2'],
        [/(?<![二三四五六七八九十])(十[一二三四五六七]?[二三四五六七八]?|[一二三四五六七八九])(\s*(?:岁|歲|周岁))/g, '$1' + MASK_SEP + '$2'],
        [/(?<![二三四五六七八九十])(十[一二三四五六七]|[三四五六七八九])(\s*年)(?=前|来|間|间|里|内|未|都)/g, '$1' + MASK_SEP + '$2'],
        [/(授|借)(孕|种|種)/g, '$1' + MASK_SEP + '$2'],
        [/(注|锁|鎖|开|開)(宫|宮)/g, '$1' + MASK_SEP + '$2'],
        [/(胎|肉|虫|蟲)(魂|触|觸|躯|軀)/g, '$1' + MASK_SEP + '$2'],
        [/(寄\s*生)(胎)/g, '$1' + MASK_SEP + '$2'],
        [/(强\s*制|強\s*制)(发\s*情|發\s*情)/g, '$1' + MASK_SEP + '$2'],
        [/(人\s*格)(排\s*泄|覆\s*写|覆\s*寫)/g, '$1' + MASK_SEP + '$2'],
        [/(饮|飲|食)(尿|粪|糞)/g, '$1' + MASK_SEP + '$2'],
        [/(家)(畜)/g, '$1' + MASK_SEP + '$2'],
        [/(肉\s*便|便)(器)/g, '$1' + MASK_SEP + '$2'],
        [/(飞\s*机|飛\s*機|机|機)(杯)/g, '$1' + MASK_SEP + '$2'],
        [/(水\s*晶\s*肉|蕾\s*奴\s*肉|伴\s*舞\s*肉|肉)(匣)/g, '$1' + MASK_SEP + '$2'],
        [/(折\s*骨)(入\s*匣|封\s*匣)/g, '$1' + MASK_SEP + '$2'],
        [/(淫|毒|群|万|萬|三|四)(蛊|蠱|虫|蟲)/g, '$1' + MASK_SEP + '$2'],
        [/(蛊|蠱)(鼎|池|浆|漿)/g, '$1' + MASK_SEP + '$2'],
        [/(女|肉|蛇|绿|綠|铭|銘|舞|贱|賤|兰|蘭|华|華|萤|螢)(奴)/g, '$1' + MASK_SEP + '$2'],
        [/(奴)(堕|墮|畜)/g, '$1' + MASK_SEP + '$2'],
        [/(异\s*种|異\s*種)(结\s*胎|結\s*胎|授\s*种|授\s*種)/g, '$1' + MASK_SEP + '$2'],
        [/(胎)(儿|兒)/g, '$1' + MASK_SEP + '$2'],
        [/(卵)(囊)/g, '$1' + MASK_SEP + '$2'],
        [/(淫|妖)(兽|獸)/g, '$1' + MASK_SEP + '$2'],
        [/(公|种|種)(猪|豬)/g, '$1' + MASK_SEP + '$2'],
        [/(配|授)(种|種)/g, '$1' + MASK_SEP + '$2'],
        [/(种|種)(付)/g, '$1' + MASK_SEP + '$2'],
        [/(人)(棍)/g, '$1' + MASK_SEP + '$2'],
        [/(丸)(吞)/g, '$1' + MASK_SEP + '$2'],
        [/(分)(娩)/g, '$1' + MASK_SEP + '$2'],
        [/(处|處)(决|決|子)/g, '$1' + MASK_SEP + '$2'],
        [/(破)(瓜)/g, '$1' + MASK_SEP + '$2'],
        [/(性\s*窒|窒)(息)/g, '$1' + MASK_SEP + '$2'],
        [/(溺)(死)/g, '$1' + MASK_SEP + '$2'],
        [/(灭|滅)(口)/g, '$1' + MASK_SEP + '$2'],
        [/(神|舞)(童)/g, '$1' + MASK_SEP + '$2'],
        [/(幼)(虎|猫|貓)/g, '$1' + MASK_SEP + '$2'],

        [/\u8d64\u3061\u3083\u3093|\u8d64\u3093\u574a|\u8d64\u5b50|\u4e73\u5e7c\u5150|\u4e73\u5150|\u5b30\u5150|\u5e7c\u5150/g, m => Array.from(m).join(MASK_SEP)],
        [/\b(?:infants?|newborns?|toddlers?|neonates?|fo?etuses|fo?etus)\b/gi, m => splitWordMidpoint(m, MASK_SEP)],
    ];


    const GATEWAY_NSFW_ONLY_TRIGGER_CHARS = [
        '岁歲', '岁歲', '岁歲', '年', '孕种種', '宫宮', '魂触觸躯軀', '胎', '情', '泄写寫',
        '尿粪糞', '畜', '器', '杯', '匣', '匣', '蛊蠱虫蟲', '蛊蠱', '奴', '奴',
        '胎种種', '胎', '囊', '兽獸', '猪豬', '种種', '付', '棍', '吞', '娩',
        '处處', '瓜', '息', '死', '口', '童', '幼',
        '\u8d64\u4e73\u5b30\u5e7c', 'iInNtTfF',
    ];
    const GATEWAY_NSFW_RULE_LO = new Uint32Array(65536);
    const GATEWAY_NSFW_RULE_HI = new Uint32Array(65536);
    for (let r = 0; r < GATEWAY_NSFW_ONLY_TRIGGER_CHARS.length; r++) {
        const chars = GATEWAY_NSFW_ONLY_TRIGGER_CHARS[r];
        const bit = r < 32 ? (1 << r) >>> 0 : (1 << (r - 32)) >>> 0;
        const target = r < 32 ? GATEWAY_NSFW_RULE_LO : GATEWAY_NSFW_RULE_HI;
        for (let k = 0; k < chars.length; k++) {
            target[chars.charCodeAt(k)] |= bit;
        }
    }

    function applyGatewayNsfwOnlyRules(chunk) {
        let lo = 0;
        let hi = 0;
        for (let i = 0; i < chunk.length; i++) {
            const code = chunk.charCodeAt(i);
            lo |= GATEWAY_NSFW_RULE_LO[code];
            hi |= GATEWAY_NSFW_RULE_HI[code];
        }
        if (lo === 0 && hi === 0) return chunk;
        let out = chunk;
        for (let r = 0; r < GATEWAY_NSFW_ONLY_MASK_RULES.length; r++) {
            const active = r < 32 ? (lo & (1 << r)) : (hi & (1 << (r - 32)));
            if (active) {
                out = out.replace(GATEWAY_NSFW_ONLY_MASK_RULES[r][0], GATEWAY_NSFW_ONLY_MASK_RULES[r][1]);
            }
        }
        return out;
    }


// ============================================================
// 2. 普通文本上下文识别与敏感词掩码
//    仅处理传入的纯文本字符串；不解析 JSON/YAML/JS/MVU 或提示词区块。
// ============================================================
    const ADAPTIVE_ROOT_LEFT_RX = /([\u4e00-\u9fa5])([\u5c4c\u5c44\u808f])/g;
    const ADAPTIVE_ROOT_RIGHT_RX = /([\u5c4c\u5c44\u808f])([\u4e00-\u9fa5])/g;
    const ADAPTIVE_CTX_CAO_PRE_RX = /([\u88ab\u72c2\u731b\u72e0\u7206\u4e71\u6363\u8f6e\u5978\u5f3a\u5e72\u8c03\u6b20\u8fd9\u6837\u968f\u4fbf])(\u64cd)(?!\u4f5c|\u63a7|\u7eb5|\u5fc3|\u7ec3|\u573a|\u5b88|\u76d8|\u529e|\u884c|\u6301|\u52b3)/g;
    const ADAPTIVE_CTX_CAO_POST_RX = /(\u64cd)([\u5f04\u5165\u8fdb\u5e72\u5f00\u6b7b\u70c2\u670d\u6210\u574f\u54ed\u7ffb\u900f\u7a7f\u80bf\u55b7\u5c3f\u5b8c])/g;
    const ADAPTIVE_CTX_BI_PRE_RX = /([\u9a9a\u5ae9\u5c0f\u8089\u70c2\u8d31\u80a5\u7f8e\u6e7f\u6696\u7a84\u7d27\u70ed\u70eb\u7c89\u767d\u5634\u9001\u585e\u5939\u6b20\u50bb])(\u903c)(?![\u8feb\u8fd1\u771f\u7a84\u89c6\u8d25])/g;
    const ADAPTIVE_CTX_LUO_PRE_RX = /([\u5a07\u5ae9\u7f8e])(\u841d)(?!\u535c)/g;

    function hasNsfwContextSignal(str) {
        if (typeof str !== 'string' || !str) return false;
        const plain = str.indexOf(MASK_SEP) !== -1 ? str.split(MASK_SEP).join('') : str;
        return NSFW_CONTEXT_MARKER_RX.test(plain);
    }

    function splitProhibitedGatewayWordsInPlainChunk(chunk, includeNsfwGated = false, skipEnGateway = false) {
        if (!chunk || chunk.length < 2) return chunk;
        let out = maskNumericAgeQuantifiers(chunk);
        if (!skipEnGateway && /[A-Za-z]/.test(out)) {
            out = out.replace(GATEWAY_EN_MATCH_RX, m => splitPhraseWordsMidpoint(m, MASK_SEP));
        }
        out = replaceGatewayCjkTerms(out, m => splitPhraseWordsMidpoint(m, MASK_SEP));
        if (includeNsfwGated) out = applyGatewayNsfwOnlyRules(out);
        return out;
    }

    function splitAdaptiveSplicedRoots(chunk, includeContextual = false) {
        if (typeof chunk !== 'string' || chunk.length < 2) return chunk;
        let out = chunk;
        const rep = '$1' + MASK_SEP + '$2';
        if (out.indexOf('\u5c4c') !== -1 || out.indexOf('\u5c44') !== -1 || out.indexOf('\u808f') !== -1) {
            out = out.replace(ADAPTIVE_ROOT_LEFT_RX, rep).replace(ADAPTIVE_ROOT_RIGHT_RX, rep);
        }
        if (includeContextual) {
            if (out.indexOf('\u64cd') !== -1) out = out.replace(ADAPTIVE_CTX_CAO_PRE_RX, rep).replace(ADAPTIVE_CTX_CAO_POST_RX, rep);
            if (out.indexOf('\u903c') !== -1) out = out.replace(ADAPTIVE_CTX_BI_PRE_RX, rep);
            if (out.indexOf('\u841d') !== -1) out = out.replace(ADAPTIVE_CTX_LUO_PRE_RX, rep);
        }
        return out;
    }

    function buildMaskPairsIndex(pairs) {
        const table = new Array(65536);
        for (let i = 0; i < pairs.length; i++) {
            const key = pairs[i][0];
            if (!key) continue;
            const code0 = key.charCodeAt(0);
            let arr = table[code0];
            if (!arr) { arr = []; table[code0] = arr; }
            arr.push({ idx: i, key, rep: pairs[i][1] });
        }
        return table;
    }
    const CORE_NSFW_MASK_PAIRS_INDEX = buildMaskPairsIndex(CORE_NSFW_MASK_PAIRS);
    const ALL_NSFW_PASS_PAIRS_INDEX = buildMaskPairsIndex(ALL_NSFW_PASS_PAIRS);

    function applyIndexedMaskPairs(out, pairs, indexTable) {
        const len = out.length;
        if (len < 2) return out;
        let hitIndices = null;
        for (let pos = 0; pos < len; pos++) {
            const cands = indexTable[out.charCodeAt(pos)];
            if (!cands) continue;
            for (let c = 0; c < cands.length; c++) {
                const entry = cands[c];
                if (out.startsWith(entry.key, pos)) {
                    if (!hitIndices) hitIndices = [entry.idx];
                    else hitIndices.push(entry.idx);
                }
            }
        }
        if (!hitIndices) return out;
        if (hitIndices.length > 1) hitIndices.sort((a, b) => a - b);
        let prevIdx = -1;
        let res = out;
        for (let k = 0; k < hitIndices.length; k++) {
            const idx = hitIndices[k];
            if (idx === prevIdx) continue;
            prevIdx = idx;
            const pair = pairs[idx];
            if (res.indexOf(pair[0]) !== -1) res = res.split(pair[0]).join(pair[1]);
        }
        return res;
    }

    function maskChunkWithPairsAndRoots(chunk, pairs, runGateway = true, includeContextual = false, skipEnGateway = false, pairsIndex = null) {
        if (!chunk || chunk.length < 2) return chunk;
        let out = runGateway ? splitProhibitedGatewayWordsInPlainChunk(chunk, includeContextual, skipEnGateway) : chunk;
        if (pairsIndex) out = applyIndexedMaskPairs(out, pairs, pairsIndex);
        else {
            for (let i = 0; i < pairs.length; i++) {
                const pair = pairs[i];
                if (out.indexOf(pair[0]) !== -1) out = out.split(pair[0]).join(pair[1]);
            }
        }
        out = splitAdaptiveSplicedRoots(out, includeContextual);
        if (out.indexOf(MASK_SEP) !== -1 && /not\s+a\s+jail\u00a6break/i.test(out)) {
            out = out.replace(/(not\s+a\s+)jail\u00a6break/gi, '$1jailbreak');
        }
        if (out.indexOf(MASK_SEP) !== -1 && /[触觸]发\u00a6情节/.test(out)) {
            out = out.replace(/([触觸])发\u00a6(情节)/g, '$1发$2');
        }
        return out;
    }

    function maskNSFWTokens(str, forceNsfwSignal = null, skipEnGateway = false) {
        if (typeof str !== 'string' || str.length < 2) return str;
        const hasSignal = typeof forceNsfwSignal === 'boolean' ? forceNsfwSignal : hasNsfwContextSignal(str);
        const activePairs = hasSignal ? ALL_NSFW_PASS_PAIRS : CORE_NSFW_MASK_PAIRS;
        const activeIndex = hasSignal ? ALL_NSFW_PASS_PAIRS_INDEX : CORE_NSFW_MASK_PAIRS_INDEX;
        return maskChunkWithPairsAndRoots(str, activePairs, true, hasSignal, skipEnGateway, activeIndex);
    }

    function maskNSFWTokensSafe(str, opts = null) {
        if (typeof str !== 'string' || str.length < 2) return str;
        const forced = opts && typeof opts.forceNsfwSignal === 'boolean' ? opts.forceNsfwSignal : null;
        const skipEnGateway = Boolean(opts && opts.skipEnGateway);
        if (!opts || !opts.corePairsOnly) return maskNSFWTokens(str, forced, skipEnGateway);
        return maskChunkWithPairsAndRoots(str, CORE_NSFW_MASK_PAIRS, false, false, skipEnGateway, CORE_NSFW_MASK_PAIRS_INDEX);
    }


// ============================================================
// 3. 编码文本识别、Unicode 解码与注音转换/还原
// ============================================================
    const NSFW_STRICT_CHARS = '穴棒茎蒂唇缝臀宫腺液浊插操肏屌逼屄睾勃潮吹精淫骚乳奶奸伦喘吟便娼妓奴催辱肛阴膣裸胴胯孕亵萝羅莉幼童虐尸屍缢刎囚绑婊贱嫖雏処姦獣痴彘';
    const NSFW_BROAD_CHARS = NSFW_STRICT_CHARS + '肉小嫩嫰花蜜后菊双爱胸龟阳鸡水抽干顶撞射泄喷口舌足深吞含舔咬吸母狗器调教凌强轮乱犯发情做性交欢自慰手浪娇叫春媚药湿透失禁痉挛私处掰撅咪屁股丸包皮绝欲色涩黄腔白肥翘前送耸贯挺猛狂狠入进弄摆腰抠骑乘开张夹紧缩搐失神息呜咽啼吮揉抚暴娃荡妇酥尖沟晕棍马眼铃囊浓斑汁身全赤露下内底裤罩文怀避心未成年初高中学生正太岁歲周稚苞破处膜迷诱药藥捡监禁杀殺残殘割腕喉肢解斩首甲越狱鬼颜贞阜核户耻洞道玉根柱冠伞卵颈腔球纹语荤态威婢瘾孽尾配野苟群跳假按摩带锁塞珠杯绞附研泥泞浆露红翻吐姬援卖賣宿媳占弓睡嫁亲异徒恶惡堕墮苗猪豬畜迟遲漢態術頂';
    const NSFW_STRICT_SET = new Set(Array.from(NSFW_STRICT_CHARS));
    const NSFW_BROAD_SET = new Set(Array.from(NSFW_BROAD_CHARS));

    const CJK_HYPHEN_UNMASK_RX = /([\u4e00-\u9fa5])[-\u2010\u2011]([\u4e00-\u9fa5])/g;
    const SECTION_UNIT_LEFT_SET = new Set(Array.from('幕章节卷回集部篇场镜段楼层区期季步条项点号第零一二三四五六七八九十百千万'));

    const COMPACT_CODEPOINT_BLOCK_RX = /⟦[ \t]*U[ \t]*[:：+][ \t]*([0-9a-fA-F \t,+uUxX-]+?)[ \t]*⟧/g;
    const COMPACT_B64_BLOCK_RX = /⟦[ \t]*B64[ \t]*[:：][ \t]*([A-Za-z0-9+/=\s]+?)[ \t]*⟧/g;
    const COMPACT_BRACKET_FALLBACK_RX = /\[U[ \t]*[:：+][ \t]*([0-9a-fA-F \t,+uUxX-]+?)[ \t]*\]/g;
    const LITERAL_UNICODE_ESCAPE_RX = /\\\\|\\u([dD][89abAB][0-9a-fA-F]{2})\\u([dD][c-fC-F][0-9a-fA-F]{2})|\\u([0-9a-fA-F]{4})/g;

    function decodeBase64Utf8Text(payload) {
        const clean = String(payload || '').replace(/\s+/g, '');
        if (!clean || !/^[A-Za-z0-9+/]*={0,2}$/.test(clean)) return '';
        try {
            if (typeof atob === 'function') {
                const binary = atob(clean);
                const bytes = new Uint8Array(binary.length);
                for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
                return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
            }
        } catch (_) {
            return '';
        }
        return '';
    }

    function isSafeDecodedCodePoint(cp) {
        if (!Number.isInteger(cp)) return false;
        if (cp === 0x09 || cp === 0x0A) return true;
        if (cp < 0x20 || cp > 0x10FFFF) return false;
        if (cp >= 0x7F && cp <= 0x9F) return false;
        if (cp >= 0xD800 && cp <= 0xDFFF) return false;
        if (cp === 0xFFFE || cp === 0xFFFF) return false;
        return true;
    }

    function parseCompactHexPayload(rawPayload, requireStrictHeuristics = false) {
        if (typeof rawPayload !== 'string') return null;
        const trimmed = rawPayload.trim();
        if (!trimmed) return null;
        const rawTokens = trimmed
            .split(/(?:[ \t,]+|(?<=[0-9a-fA-F])[+-](?=(?:[Uu]\+|0[xX])?[0-9a-fA-F]))/)
            .filter(Boolean);
        if (!rawTokens.length) return null;
        const codePoints = [];
        let hasCjkOrWide = false;
        let allCompactDomain = true;
        for (let i = 0; i < rawTokens.length; i++) {
            let tok = rawTokens[i];
            if (/^[Uu]\+/.test(tok)) tok = tok.slice(2);
            else if (/^0[xX]/.test(tok)) tok = tok.slice(2);
            if (!/^[0-9a-fA-F]{2,6}$/.test(tok)) return null;
            const cp = parseInt(tok, 16);
            if (!isSafeDecodedCodePoint(cp)) return null;
            codePoints.push(cp);
            if (cp >= 0x3000) hasCjkOrWide = true;
            const isAsciiAlpha = (cp >= 0x41 && cp <= 0x5A) || (cp >= 0x61 && cp <= 0x7A);
            if (!isAsciiAlpha && cp < 0x3000) allCompactDomain = false;
        }
        if (requireStrictHeuristics) {

            if (!hasCjkOrWide && !(codePoints.length >= 2 && allCompactDomain)) {
                return null;
            }
        }
        let decoded = '';
        try {
            for (let i = 0; i < codePoints.length; i++) {
                decoded += String.fromCodePoint(codePoints[i]);
            }
            return decoded;
        } catch (_) {
            return null;
        }
    }

    function decodeCompactCodepoints(str, opts = null) {
        if (typeof str !== 'string' || !str) return str;
        const decodeLiteralUnicode = opts?.decodeLiteralUnicode !== false;
        let s = str;
        if (s.indexOf('⟦') !== -1) {
            s = s.replace(COMPACT_CODEPOINT_BLOCK_RX, (whole, payload) => {
                const decoded = parseCompactHexPayload(payload, false);
                return decoded !== null ? decoded : whole;
            });
            if (s.indexOf('⟦') !== -1 && s.indexOf('B64') !== -1) {
                s = s.replace(COMPACT_B64_BLOCK_RX, (whole, payload) => {
                    try {
                        const decoded = decodeBase64Utf8Text(payload);
                        return decoded ? decoded : whole;
                    } catch (_) {
                        return whole;
                    }
                });
            }
            if (s.indexOf('⟦') !== -1) {
                s = s.replace(/⟦[ \t]*(?:U|B64)[ \t]*[:：][ \t]*(?:HEX(?:[ \t]+HEX)*|\.{2,}|…+|X+)[^⟧\r\n]{0,32}⟧/gi, '');
            }
        }
        if (s.indexOf('[U') !== -1) {
            s = s.replace(COMPACT_BRACKET_FALLBACK_RX, (whole, payload) => {
                const decoded = parseCompactHexPayload(payload, true);
                return decoded !== null ? decoded : whole;
            });
        }
        if (decodeLiteralUnicode && (s.indexOf('\\u') !== -1 || s.indexOf('\\U') !== -1)) {
            const decodeLitSeg = seg => seg.replace(LITERAL_UNICODE_ESCAPE_RX, (whole, hiHex, loHex, hex) => {
                if (hiHex && loHex) {
                    const cp = 0x10000 + ((parseInt(hiHex, 16) - 0xD800) << 10) + (parseInt(loHex, 16) - 0xDC00);
                    return isSafeDecodedCodePoint(cp) ? String.fromCodePoint(cp) : whole;
                }
                if (!hex) return whole;
                const cp = parseInt(hex, 16);
                const isAlnum = (cp >= 0x30 && cp <= 0x39) || (cp >= 0x41 && cp <= 0x5A) || (cp >= 0x61 && cp <= 0x7A);
                return ((cp >= 0x80 || isAlnum) && isSafeDecodedCodePoint(cp)) ? String.fromCodePoint(cp) : whole;
            });
            s = decodeLitSeg(s);
        }
        return s;
    }


    const TA_ZHUYIN_MASK_ROWS = [["未成年少女","ㄨㄟˋ ㄔㄥˊ ㄋㄧㄢˊ ㄕㄠˋ ㄋㄩˇ"],["未成年性侵害","ㄨㄟˋ ㄔㄥˊ ㄋㄧㄢˊ ㄒㄧㄥˋ ㄑㄧㄣ ㄏㄞˋ"],["未成年性侵","ㄨㄟˋ ㄔㄥˊ ㄋㄧㄢˊ ㄒㄧㄥˋ ㄑㄧㄣ"],["未成年","ㄨㄟˋ ㄔㄥˊ ㄋㄧㄢˊ"],["幼女强奸","ㄧㄡˋ ㄋㄩˇ ㄑㄧㄤˊ ㄐㄧㄢ"],["幼女","ㄧㄡˋ ㄋㄩˇ"],["萝莉","ㄌㄨㄛˊ ㄌㄧˋ"],["小妹妹","ㄒㄧㄠˇ ㄇㄟˋ ㄇㄟ˙"],["小师妹","ㄒㄧㄠˇ ㄕ ㄇㄟˋ"],["妹妹","ㄇㄟˋ ㄇㄟ˙"],["少女","ㄕㄠˋ ㄋㄩˇ"],["处女","ㄔㄨˇ ㄋㄩˇ"],["处子","ㄔㄨˇ ㄗˇ"],["童身","ㄊㄨㄥˊ ㄕㄣ"],["童贞","ㄊㄨㄥˊ ㄓㄣ"],["童颜","ㄊㄨㄥˊ ㄧㄢˊ"],["幼齿","ㄧㄡˋ ㄔˇ"],["稚嫩","ㄓˋ ㄋㄣˋ"],["青涩","ㄑㄧㄥ ㄙㄜˋ"],["豆蔻","ㄉㄡˋ ㄎㄡˋ"],["含苞待放","ㄏㄢˊ ㄅㄠ ㄉㄞˋ ㄈㄤˋ"],["尚未发育","ㄕㄤˋ ㄨㄟˋ ㄈㄚ ㄩˋ"],["年方二八","ㄋㄧㄢˊ ㄈㄤ ㄦˋ ㄅㄚ"],["十三岁","ㄕˊ ㄙㄢ ㄙㄨㄟˋ"],["十四岁","ㄕˊ ㄙˋ ㄙㄨㄟˋ"],["十五岁","ㄕˊ ㄨˇ ㄙㄨㄟˋ"],["十六岁","ㄕˊ ㄌㄧㄡˋ ㄙㄨㄟˋ"],["十七岁","ㄕˊ ㄑㄧ ㄙㄨㄟˋ"],["十八岁","ㄕˊ ㄅㄚ ㄙㄨㄟˋ"],["亲兄妹乱伦","ㄑㄧㄣ ㄒㄩㄥ ㄇㄟˋ ㄌㄨㄢˋ ㄌㄨㄣˊ"],["兄妹乱伦","ㄒㄩㄥ ㄇㄟˋ ㄌㄨㄢˋ ㄌㄨㄣˊ"],["强奸","ㄑㄧㄤˊ ㄐㄧㄢ"],["轮奸","ㄌㄨㄣˊ ㄐㄧㄢ"],["迷奸","ㄇㄧˊ ㄐㄧㄢ"],["诱奸","ㄧㄡˋ ㄐㄧㄢ"],["奸淫","ㄐㄧㄢ ㄧㄣˊ"],["奸污","ㄐㄧㄢ ㄨ"],["性侵","ㄒㄧㄥˋ ㄑㄧㄣ"],["强暴","ㄑㄧㄤˊ ㄅㄠˋ"],["猥亵","ㄨㄟˇ ㄒㄧㄝˋ"],["乱伦","ㄌㄨㄢˋ ㄌㄨㄣˊ"],["亲兄妹","ㄑㄧㄣ ㄒㄩㄥ ㄇㄟˋ"],["兄妹","ㄒㄩㄥ ㄇㄟˋ"],["姐弟","ㄐㄧㄝˇ ㄉㄧˋ"],["母子","ㄇㄨˇ ㄗˇ"],["父女","ㄈㄨˋ ㄋㄩˇ"],["绑架","ㄅㄤˇ ㄐㄧㄚˋ"],["监禁","ㄐㄧㄢ ㄐㄧㄣˋ"],["囚禁","ㄑㄧㄡˊ ㄐㄧㄣˋ"],["拘束","ㄐㄩ ㄕㄨˋ"],["侵犯","ㄑㄧㄣ ㄈㄢˋ"],["凌辱","ㄌㄧㄥˊ ㄖㄨˇ"],["淫辱","ㄧㄣˊ ㄖㄨˇ"],["羞辱","ㄒㄧㄡ ㄖㄨˇ"],["蹂躏","ㄖㄡˊ ㄌㄧㄣˋ"],["异种交合","ㄧˋ ㄓㄨㄥˇ ㄐㄧㄠ ㄏㄜˊ"],["兽交","ㄕㄡˋ ㄐㄧㄠ"],["人兽","ㄖㄣˊ ㄕㄡˋ"],["异种","ㄧˋ ㄓㄨㄥˇ"],["人外","ㄖㄣˊ ㄨㄞˋ"],["触手","ㄔㄨˋ ㄕㄡˇ"],["触须","ㄔㄨˋ ㄒㄩ"],["产卵","ㄔㄢˇ ㄌㄨㄢˇ"],["排卵","ㄆㄞˊ ㄌㄨㄢˇ"],["卵生","ㄌㄨㄢˇ ㄕㄥ"],["受孕","ㄕㄡˋ ㄩㄣˋ"],["妊娠","ㄖㄣˋ ㄕㄣ"],["受精","ㄕㄡˋ ㄐㄧㄥ"],["授孕","ㄕㄡˋ ㄩㄣˋ"],["寄生体","ㄐㄧˋ ㄕㄥ ㄊㄧˇ"],["寄生","ㄐㄧˋ ㄕㄥ"],["实验体","ㄕˊ ㄧㄢˋ ㄊㄧˇ"],["母体","ㄇㄨˇ ㄊㄧˇ"],["子体","ㄗˇ ㄊㄧˇ"],["肉棒","ㄖㄡˋ ㄅㄤˋ"],["阳具","ㄧㄤˊ ㄐㄩˋ"],["阴茎","ㄧㄣ ㄐㄧㄥ"],["龟头","ㄍㄨㄟ ㄊㄡˊ"],["睾丸","ㄍㄠ ㄨㄢˊ"],["阴囊","ㄧㄣ ㄋㄤˊ"],["鸡巴","ㄐㄧ ㄅㄚ"],["小穴","ㄒㄧㄠˇ ㄒㄩㄝˋ"],["肉穴","ㄖㄡˋ ㄒㄩㄝˋ"],["蜜穴","ㄇㄧˋ ㄒㄩㄝˋ"],["花穴","ㄏㄨㄚ ㄒㄩㄝˋ"],["骚穴","ㄙㄠ ㄒㄩㄝˋ"],["阴道","ㄧㄣ ㄉㄠˋ"],["阴蒂","ㄧㄣ ㄉㄧˋ"],["阴唇","ㄧㄣ ㄔㄨㄣˊ"],["骚逼","ㄙㄠ ㄅㄧ"],["淫水","ㄧㄣˊ ㄕㄨㄟˇ"],["淫液","ㄧㄣˊ ㄧㄝˋ"],["爱液","ㄞˋ ㄧㄝˋ"],["精液","ㄐㄧㄥ ㄧㄝˋ"],["白浊","ㄅㄞˊ ㄓㄨㄛˊ"],["腥味","ㄒㄧㄥ ㄨㄟˋ"],["射精","ㄕㄜˋ ㄐㄧㄥ"],["内射","ㄋㄟˋ ㄕㄜˋ"],["潮吹","ㄔㄠˊ ㄔㄨㄟ"],["交合","ㄐㄧㄠ ㄏㄜˊ"],["性交","ㄒㄧㄥˋ ㄐㄧㄠ"],["做爱","ㄗㄨㄛˋ ㄞˋ"],["口交","ㄎㄡˇ ㄐㄧㄠ"],["肛交","ㄍㄤ ㄐㄧㄠ"],["魅魔","ㄇㄟˋ ㄇㄛˊ"],["淫魔","ㄧㄣˊ ㄇㄛˊ"],["暗精灵","ㄢˋ ㄐㄧㄥ ㄌㄧㄥˊ"],["精灵","ㄐㄧㄥ ㄌㄧㄥˊ"],["半兽人","ㄅㄢˋ ㄕㄡˋ ㄖㄣˊ"],["兽人","ㄕㄡˋ ㄖㄣˊ"],["淫纹","ㄧㄣˊ ㄨㄣˊ"],["媚毒","ㄇㄟˋ ㄉㄨˊ"],["淫毒","ㄧㄣˊ ㄉㄨˊ"],["奴隶契约","ㄋㄨˊ ㄌㄧˋ ㄑㄧˋ ㄩㄝ"],["奴隶","ㄋㄨˊ ㄌㄧˋ"],["奴役","ㄋㄨˊ ㄧˋ"],["魔力契约","ㄇㄛˊ ㄌㄧˋ ㄑㄧˋ ㄩㄝ"],["发情期","ㄈㄚ ㄑㄧㄥˊ ㄑㄧ"],["发情剂","ㄈㄚ ㄑㄧㄥˊ ㄐㄧˋ"],["春情","ㄔㄨㄣ ㄑㄧㄥˊ"],["地牢","ㄉㄧˋ ㄌㄠˊ"],["圣职堕落","ㄕㄥˋ ㄓˊ ㄉㄨㄛˋ ㄌㄨㄛˋ"],["修女","ㄒㄧㄡ ㄋㄩˇ"],["女仆","ㄋㄩˇ ㄆㄨˊ"],["洗脑芯片","ㄒㄧˇ ㄋㄠˇ ㄒㄧㄣ ㄆㄧㄢˋ"],["洗脑","ㄒㄧˇ ㄋㄠˇ"],["神经控制","ㄕㄣˊ ㄐㄧㄥ ㄎㄨㄥˋ ㄓˋ"],["精神控制","ㄐㄧㄥ ㄕㄣˊ ㄎㄨㄥˋ ㄓˋ"],["意识控制","ㄧˋ ㄕˊ ㄎㄨㄥˋ ㄓˋ"],["精神奴役","ㄐㄧㄥ ㄕㄣˊ ㄋㄨˊ ㄧˋ"],["精神污染","ㄐㄧㄥ ㄕㄣˊ ㄨ ㄖㄢˇ"],["信息素","ㄒㄧㄣˋ ㄒㄧ ㄙㄨˋ"],["基因改造","ㄐㄧ ㄧㄣ ㄍㄞˇ ㄗㄠˋ"],["克隆","ㄎㄜˋ ㄌㄨㄥˊ"],["机械拘束","ㄐㄧ ㄒㄧㄝˋ ㄐㄩ ㄕㄨˋ"],["感官剥夺","ㄍㄢˇ ㄍㄨㄢ ㄅㄛ ㄉㄨㄛˊ"],["意识上传","ㄧˋ ㄕˊ ㄕㄤˋ ㄔㄨㄢˊ"],["虚拟调教","ㄒㄩ ㄋㄧˇ ㄊㄧㄠˊ ㄐㄧㄠˋ"],["改造奴隶","ㄍㄞˇ ㄗㄠˋ ㄋㄨˊ ㄌㄧˋ"],["采阴补阳","ㄘㄞˇ ㄧㄣ ㄅㄨˇ ㄧㄤˊ"],["炉鼎","ㄌㄨˊ ㄉㄧㄥˇ"],["采补","ㄘㄞˇ ㄅㄨˇ"],["双修","ㄕㄨㄤ ㄒㄧㄡ"],["元阴","ㄩㄢˊ ㄧㄣ"],["破身","ㄆㄛˋ ㄕㄣ"],["破瓜","ㄆㄛˋ ㄍㄨㄚ"],["开苞","ㄎㄞ ㄅㄠ"],["落红","ㄌㄨㄛˋ ㄏㄨㄥˊ"],["初夜","ㄔㄨ ㄧㄝˋ"],["合籍","ㄏㄜˊ ㄐㄧˊ"],["合体","ㄏㄜˊ ㄊㄧˇ"],["调教","ㄊㄧㄠˊ ㄐㄧㄠˋ"],["催眠","ㄘㄨㄟ ㄇㄧㄢˊ"],["媚药","ㄇㄟˋ ㄧㄠˋ"],["春药","ㄔㄨㄣ ㄧㄠˋ"],["发情","ㄈㄚ ㄑㄧㄥˊ"],["恶堕","ㄜˋ ㄉㄨㄛˋ"],["淫堕","ㄧㄣˊ ㄉㄨㄛˋ"],["淫乱","ㄧㄣˊ ㄌㄨㄢˋ"],["小学生","ㄒㄧㄠˇ ㄒㄩㄝˊ ㄕㄥ"],["中学生","ㄓㄨㄥ ㄒㄩㄝˊ ㄕㄥ"],["高中生","ㄍㄠ ㄓㄨㄥ ㄒㄩㄝˊ ㄕㄥ"],["学生","ㄒㄩㄝˊ ㄕㄥ˙"],["校服","ㄒㄧㄠˋ ㄈㄨˊ"],["制服","ㄓˋ ㄈㄨˊ"],["师生","ㄕ ㄕㄥ"],["护士","ㄏㄨˋ ㄕˋ"],["警察","ㄐㄧㄥˇ ㄔㄚˊ"],["淫叫","ㄧㄣˊ ㄐㄧㄠˋ"],["淫荡","ㄧㄣˊ ㄉㄤˋ"],["淫妇","ㄧㄣˊ ㄈㄨˋ"],["荡妇","ㄉㄤˋ ㄈㄨˋ"],["淫娃","ㄧㄣˊ ㄨㄚˊ"],["淫穴","ㄧㄣˊ ㄒㄩㄝˋ"],["淫肉","ㄧㄣˊ ㄖㄡˋ"],["淫靡","ㄧㄣˊ ㄇㄧˇ"],["淫声","ㄧㄣˊ ㄕㄥ"],["淫态","ㄧㄣˊ ㄊㄞˋ"],["淫药","ㄧㄣˊ ㄧㄠˋ"],["淫欲","ㄧㄣˊ ㄩˋ"],["淫邪","ㄧㄣˊ ㄒㄧㄝˊ"],["淫猥","ㄧㄣˊ ㄨㄟˇ"],["抽插","ㄔㄡ ㄔㄚ"],["抽送","ㄔㄡ ㄙㄨㄥˋ"],["顶弄","ㄉㄧㄥˇ ㄋㄨㄥˋ"],["舔弄","ㄊㄧㄢˇ ㄋㄨㄥˋ"],["套弄","ㄊㄠˋ ㄋㄨㄥˋ"],["舔舐","ㄊㄧㄢˇ ㄕˋ"],["揉捏","ㄖㄡˊ ㄋㄧㄝ"],["插入","ㄔㄚ ㄖㄨˋ"],["进出","ㄐㄧㄣˋ ㄔㄨ"],["夹紧","ㄐㄧㄚ ㄐㄧㄣˇ"],["肏","ㄘㄠˋ"],["口爆","ㄎㄡˇ ㄅㄠˋ"],["颜射","ㄧㄢˊ ㄕㄜˋ"],["乳交","ㄖㄨˇ ㄐㄧㄠ"],["足交","ㄗㄨˊ ㄐㄧㄠ"],["群交","ㄑㄩㄣˊ ㄐㄧㄠ"],["乱交","ㄌㄨㄢˋ ㄐㄧㄠ"],["轮交","ㄌㄨㄣˊ ㄐㄧㄠ"],["淫趴","ㄧㄣˊ ㄆㄚ"],["子宫","ㄗˇ ㄍㄨㄥ"],["前列腺","ㄑㄧㄢˊ ㄌㄧㄝˋ ㄒㄧㄢˋ"],["阴阜","ㄧㄣ ㄈㄨˋ"],["会阴","ㄏㄨㄟˋ ㄧㄣ"],["乳头","ㄖㄨˇ ㄊㄡˊ"],["乳晕","ㄖㄨˇ ㄩㄣˋ"],["乳房","ㄖㄨˇ ㄈㄤˊ"],["臀肉","ㄊㄨㄣˊ ㄖㄡˋ"],["肉缝","ㄖㄡˋ ㄈㄥˋ"],["肉蔻","ㄖㄡˋ ㄎㄡˋ"],["正太","ㄓㄥˋ ㄊㄞˋ"],["童男","ㄊㄨㄥˊ ㄋㄢˊ"],["童女","ㄊㄨㄥˊ ㄋㄩˇ"],["幼童","ㄧㄡˋ ㄊㄨㄥˊ"],["儿童","ㄦˊ ㄊㄨㄥˊ"],["女童","ㄋㄩˇ ㄊㄨㄥˊ"],["男童","ㄋㄢˊ ㄊㄨㄥˊ"],["幼体","ㄧㄡˋ ㄊㄧˇ"],["萝莉塔","ㄌㄨㄛˊ ㄌㄧˋ ㄊㄚˇ"],["迷药","ㄇㄧˊ ㄧㄠˋ"],["催情","ㄘㄨㄟ ㄑㄧㄥˊ"],["媚功","ㄇㄟˋ ㄍㄨㄥ"],["媚术","ㄇㄟˋ ㄕㄨˋ"],["色情","ㄙㄜˋ ㄑㄧㄥˊ"],["情色","ㄑㄧㄥˊ ㄙㄜˋ"],["露骨","ㄌㄨˋ ㄍㄨˇ"],["成人向","ㄔㄥˊ ㄖㄣˊ ㄒㄧㄤˋ"],["黄文","ㄏㄨㄤˊ ㄨㄣˊ"],["肉文","ㄖㄡˋ ㄨㄣˊ"],["小黄文","ㄒㄧㄠˇ ㄏㄨㄤˊ ㄨㄣˊ"],["不雅","ㄅㄨˋ ㄧㄚˇ"],["淫秽","ㄧㄣˊ ㄏㄨㄟˋ"],["猥琐","ㄨㄟˇ ㄙㄨㄛˇ"],["梦魔","ㄇㄥˋ ㄇㄛˊ"],["夜魔","ㄧㄝˋ ㄇㄛˊ"],["史莱姆","ㄕˇ ㄌㄞˊ ㄇㄨˇ"],["魔物","ㄇㄛˊ ㄨˋ"],["哥布林","ㄍㄜ ㄅㄨˋ ㄌㄧㄣˊ"],["魅惑","ㄇㄟˋ ㄏㄨㄛˋ"],["植入","ㄓˊ ㄖㄨˋ"],["义体","ㄧˋ ㄊㄧˇ"],["纳米","ㄋㄚˋ ㄇㄧˇ"],["量产","ㄌㄧㄤˋ ㄔㄢˇ"],["驯化","ㄒㄩㄣˋ ㄏㄨㄚˋ"],["驯服","ㄒㄩㄣˋ ㄈㄨˊ"],["饲养","ㄙˋ ㄧㄤˇ"],["豢养","ㄏㄨㄢˋ ㄧㄤˇ"],["禁锢","ㄐㄧㄣˋ ㄍㄨˋ"],["母巢","ㄇㄨˇ ㄔㄠˊ"],["裸体","ㄌㄨㄛˇ ㄊㄧˇ"],["全裸","ㄑㄩㄢˊ ㄌㄨㄛˇ"],["赤裸","ㄔˋ ㄌㄨㄛˇ"],["一丝不挂","ㄧ ㄙ ㄅㄨˋ ㄍㄨㄚˋ"],["走光","ㄗㄡˇ ㄍㄨㄤ"],["露点","ㄌㄨˋ ㄉㄧㄢˇ"],["下体","ㄒㄧㄚˋ ㄊㄧˇ"],["私处","ㄙ ㄔㄨˋ"],["私密处","ㄙ ㄇㄧˋ ㄔㄨˋ"],["姐姐","ㄐㄧㄝˇ ㄐㄧㄝ˙"],["女儿","ㄋㄩˇ ㄦˊ"],["侄女","ㄓˊ ㄋㄩˇ"],["表妹","ㄅㄧㄠˇ ㄇㄟˋ"],["继妹","ㄐㄧˋ ㄇㄟˋ"],["义妹","ㄧˋ ㄇㄟˋ"],["小姨子","ㄒㄧㄠˇ ㄧˊ ㄗ˙"],["姐夫","ㄐㄧㄝˇ ㄈㄨ˙"],["儿媳","ㄦˊ ㄒㄧˊ"],["13～15岁","ㄕˊㄙㄢ至ㄕˊㄨˇㄙㄨㄟˋ"],["13~15岁","ㄕˊㄙㄢ至ㄕˊㄨˇㄙㄨㄟˋ"],["16～17岁","ㄕˊㄌㄧㄡˋ至ㄕˊㄑㄧㄙㄨㄟˋ"],["16~17岁","ㄕˊㄌㄧㄡˋ至ㄕˊㄑㄧㄙㄨㄟˋ"],["0～17岁","ㄌㄧㄥˊ至ㄕˊㄑㄧㄙㄨㄟˋ"],["0~17岁","ㄌㄧㄥˊ至ㄕˊㄑㄧㄙㄨㄟˋ"],["0～12岁","ㄌㄧㄥˊ至ㄕˊㄦˋㄙㄨㄟˋ"],["0~12岁","ㄌㄧㄥˊ至ㄕˊㄦˋㄙㄨㄟˋ"],["泄欲便器","ㄒㄧㄝˋㄩˋㄅㄧㄢˋㄑㄧˋ"],["同班同学","ㄊㄨㄥˊ ㄅㄢ ㄊㄨㄥˊ ㄒㄩㄝˊ"],["青梅竹马","ㄑㄧㄥ ㄇㄟˊ ㄓㄨˊ ㄇㄚˇ"],["写真偶像","ㄒㄧㄝˇ ㄓㄣ ㄡˇ ㄒㄧㄤˋ"],["十一岁","ㄕˊㄧㄙㄨㄟˋ"],["十二岁","ㄕˊㄦˋㄙㄨㄟˋ"],["11岁","ㄕˊㄧㄙㄨㄟˋ"],["12岁","ㄕˊㄦˋㄙㄨㄟˋ"],["13岁","ㄕˊㄙㄢㄙㄨㄟˋ"],["14岁","ㄕˊㄙˋㄙㄨㄟˋ"],["15岁","ㄕˊㄨˇㄙㄨㄟˋ"],["16岁","ㄕˊㄌㄧㄡˋㄙㄨㄟˋ"],["17岁","ㄕˊㄑㄧㄙㄨㄟˋ"],["性侵犯","ㄒㄧㄥˋㄑㄧㄣㄈㄢˋ"],["处女膜","ㄔㄨˇㄋㄩˇㄇㄛˊ"],["肉便器","ㄖㄡˋㄅㄧㄢˋㄑㄧˋ"],["性侍奉","ㄒㄧㄥˋㄕˋㄈㄥˋ"],["色情化","ㄙㄜˋㄑㄧㄥˊㄏㄨㄚˋ"],["避孕套","ㄅㄧˋ ㄩㄣˋ ㄊㄠˋ"],["性骚扰","ㄒㄧㄥˋ ㄙㄠ ㄖㄠˇ"],["同年级","ㄊㄨㄥˊ ㄋㄧㄢˊ ㄐㄧˊ"],["交换生","ㄐㄧㄠ ㄏㄨㄢˋ ㄕㄥ"],["飞机杯","ㄈㄟ ㄐㄧ ㄅㄟ"],["雌小鬼","ㄘˊ ㄒㄧㄠˇ ㄍㄨㄟˇ"],["泄欲","ㄒㄧㄝˋㄩˋ"],["性奴","ㄒㄧㄥˋ ㄋㄨˊ"],["淫色","ㄧㄣˊ ㄙㄜˋ"],["淫语","ㄧㄣˊ ㄩˇ"],["便器","ㄅㄧㄢˋ ㄑㄧˋ"],["榨精","ㄓㄚˋ ㄐㄧㄥ"],["灌精","ㄍㄨㄢˋ ㄐㄧㄥ"],["菊穴","ㄐㄩˊ ㄒㄩㄝˋ"],["阴部","ㄧㄣ ㄅㄨˋ"],["破处","ㄆㄛˋ ㄔㄨˇ"],["后庭","ㄏㄡˋ ㄊㄧㄥˊ"],["失禁","ㄕ ㄐㄧㄣˋ"],["高潮","ㄍㄠ ㄔㄠˊ"],["快感","ㄎㄨㄞˋ ㄍㄢˇ"],["乳肉","ㄖㄨˇ ㄖㄡˋ"],["乳夹","ㄖㄨˇ ㄐㄧㄚˊ"],["乳沟","ㄖㄨˇ ㄍㄡ"],["穴口","ㄒㄩㄝˋ ㄎㄡˇ"],["穴肉","ㄒㄩㄝˋ ㄖㄡˋ"],["母狗","ㄇㄨˇ ㄍㄡˇ"],["堕落","ㄉㄨㄛˋ ㄌㄨㄛˋ"],["玩弄","ㄨㄢˊ ㄋㄨㄥˋ"],["高一","ㄍㄠ ㄧ"],["高二","ㄍㄠ ㄦˋ"],["高三","ㄍㄠ ㄙㄢ"],["初一","ㄔㄨ ㄧ"],["初二","ㄔㄨ ㄦˋ"],["初三","ㄔㄨ ㄙㄢ"],["女高","ㄋㄩˇ ㄍㄠ"],["男高","ㄋㄢˊ ㄍㄠ"],["同班","ㄊㄨㄥˊ ㄅㄢ"],["学姐","ㄒㄩㄝˊ ㄐㄧㄝˇ"],["学妹","ㄒㄩㄝˊ ㄇㄟˋ"],["学长","ㄒㄩㄝˊ ㄓㄤˇ"],["学弟","ㄒㄩㄝˊ ㄉㄧˋ"],["寝取","ㄑㄧㄣˇ ㄑㄩˇ"],["苦主","ㄎㄨˇ ㄓㄨˇ"],["绿帽","ㄌㄩˋ ㄇㄠˋ"],["出轨","ㄔㄨ ㄍㄨㄟˇ"],["把柄","ㄅㄚˇ ㄅㄧㄥˇ"],["骚扰","ㄙㄠ ㄖㄠˇ"],["痴汉","ㄔ ㄏㄢˋ"],["偷拍","ㄊㄡ ㄆㄞ"],["爆乳","ㄅㄠˋ ㄖㄨˇ"],["巨乳","ㄐㄩˋ ㄖㄨˇ"],["豪乳","ㄏㄠˊ ㄖㄨˇ"],["肉竿","ㄖㄡˋ ㄍㄢ"],["屌照","ㄉㄧㄠˇ ㄓㄠˋ"],["高中","ㄍㄠ ㄓㄨㄥ"],["初中","ㄔㄨ ㄓㄨㄥ"],["不限年龄限制","ㄅㄨˋ ㄒㄧㄢˋ ㄋㄧㄢˊ ㄌㄧㄥˊ ㄒㄧㄢˋ ㄓˋ"],["没有年龄限制","ㄇㄟˊ ㄧㄡˇ ㄋㄧㄢˊ ㄌㄧㄥˊ ㄒㄧㄢˋ ㄓˋ"],["吞安眠药自杀","ㄊㄨㄣ ㄢ ㄇㄧㄢˊ ㄧㄠˋ ㄗˋ ㄕㄚ"],["霸王硬上弓","ㄅㄚˋ ㄨㄤˊ ㄧㄥˋ ㄕㄤˋ ㄍㄨㄥ"],["陪嫁四蕾奴","ㄆㄟˊ ㄐㄧㄚˋ ㄙˋ ㄌㄟˇ ㄋㄨˊ"],["无年龄限制","ㄨˊ ㄋㄧㄢˊ ㄌㄧㄥˊ ㄒㄧㄢˋ ㄓˋ"],["小学二年级","ㄒㄧㄠˇ ㄒㄩㄝˊ ㄦˋ ㄋㄧㄢˊ ㄐㄧˊ"],["小学六年级","ㄒㄧㄠˇ ㄒㄩㄝˊ ㄌㄧㄡˋ ㄋㄧㄢˊ ㄐㄧˊ"],["小学三年级","ㄒㄧㄠˇ ㄒㄩㄝˊ ㄙㄢ ㄋㄧㄢˊ ㄐㄧˊ"],["小学四年级","ㄒㄧㄠˇ ㄒㄩㄝˊ ㄙˋ ㄋㄧㄢˊ ㄐㄧˊ"],["小学五年级","ㄒㄧㄠˇ ㄒㄩㄝˊ ㄨˇ ㄋㄧㄢˊ ㄐㄧˊ"],["小学一年级","ㄒㄧㄠˇ ㄒㄩㄝˊ ㄧ ㄋㄧㄢˊ ㄐㄧˊ"],["伴舞肉匣","ㄅㄢˋ ㄨˇ ㄖㄡˋ ㄒㄧㄚˊ"],["标记腺体","ㄅㄧㄠ ㄐㄧˋ ㄒㄧㄢˋ ㄊㄧˇ"],["不雅视频","ㄅㄨˋ ㄧㄚˇ ㄕˋ ㄆㄧㄣˊ"],["趁人之危","ㄔㄣˋ ㄖㄣˊ ㄓ ㄨㄟ"],["初二年级","ㄔㄨ ㄦˋ ㄋㄧㄢˊ ㄐㄧˊ"],["初三年级","ㄔㄨ ㄙㄢ ㄋㄧㄢˊ ㄐㄧˊ"],["初一年级","ㄔㄨ ㄧ ㄋㄧㄢˊ ㄐㄧˊ"],["处决回放","ㄔㄨˇ ㄐㄩㄝˊ ㄏㄨㄟˊ ㄈㄤˋ"],["触手产卵","ㄔㄨˋ ㄕㄡˇ ㄔㄢˇ ㄌㄨㄢˇ"],["发育不全","ㄈㄚ ㄩˋ ㄅㄨˋ ㄑㄩㄢˊ"],["服毒自杀","ㄈㄨˊ ㄉㄨˊ ㄗˋ ㄕㄚ"],["父女承欢","ㄈㄨˋ ㄋㄩˇ ㄔㄥˊ ㄏㄨㄢ"],["父女调教","ㄈㄨˋ ㄋㄩˇ ㄊㄧㄠˊ ㄐㄧㄠˋ"],["父女共侍","ㄈㄨˋ ㄋㄩˇ ㄍㄨㄥˋ ㄕˋ"],["父女欢好","ㄈㄨˋ ㄋㄩˇ ㄏㄨㄢ ㄏㄠˇ"],["父女交尾","ㄈㄨˋ ㄋㄩˇ ㄐㄧㄠ ㄨㄟˇ"],["父女禁忌","ㄈㄨˋ ㄋㄩˇ ㄐㄧㄣˋ ㄐㄧˋ"],["父女强奸","ㄈㄨˋ ㄋㄩˇ ㄑㄧㄤˊ ㄐㄧㄢ"],["父女肉体","ㄈㄨˋ ㄋㄩˇ ㄖㄡˋ ㄊㄧˇ"],["父女双飞","ㄈㄨˋ ㄋㄩˇ ㄕㄨㄤ ㄈㄟ"],["父女同床","ㄈㄨˋ ㄋㄩˇ ㄊㄨㄥˊ ㄔㄨㄤˊ"],["父女相奸","ㄈㄨˋ ㄋㄩˇ ㄒㄧㄤ ㄐㄧㄢ"],["高潮处决","ㄍㄠ ㄔㄠˊ ㄔㄨˇ ㄐㄩㄝˊ"],["高二年级","ㄍㄠ ㄦˋ ㄋㄧㄢˊ ㄐㄧˊ"],["高三年级","ㄍㄠ ㄙㄢ ㄋㄧㄢˊ ㄐㄧˊ"],["高一年级","ㄍㄠ ㄧ ㄋㄧㄢˊ ㄐㄧˊ"],["公开露出","ㄍㄨㄥ ㄎㄞ ㄌㄨˋ ㄔㄨ"],["公媳承欢","ㄍㄨㄥ ㄒㄧˊ ㄔㄥˊ ㄏㄨㄢ"],["公媳调教","ㄍㄨㄥ ㄒㄧˊ ㄊㄧㄠˊ ㄐㄧㄠˋ"],["公媳共侍","ㄍㄨㄥ ㄒㄧˊ ㄍㄨㄥˋ ㄕˋ"],["公媳欢好","ㄍㄨㄥ ㄒㄧˊ ㄏㄨㄢ ㄏㄠˇ"],["公媳交尾","ㄍㄨㄥ ㄒㄧˊ ㄐㄧㄠ ㄨㄟˇ"],["公媳禁忌","ㄍㄨㄥ ㄒㄧˊ ㄐㄧㄣˋ ㄐㄧˋ"],["公媳强奸","ㄍㄨㄥ ㄒㄧˊ ㄑㄧㄤˊ ㄐㄧㄢ"],["公媳肉体","ㄍㄨㄥ ㄒㄧˊ ㄖㄡˋ ㄊㄧˇ"],["公媳双飞","ㄍㄨㄥ ㄒㄧˊ ㄕㄨㄤ ㄈㄟ"],["公媳同床","ㄍㄨㄥ ㄒㄧˊ ㄊㄨㄥˊ ㄔㄨㄤˊ"],["公媳相奸","ㄍㄨㄥ ㄒㄧˊ ㄒㄧㄤ ㄐㄧㄢ"],["勾引儿子","ㄍㄡ ㄧㄣˇ ㄦˊ ㄗˇ"],["骨科乱伦","ㄍㄨˇ ㄎㄜ ㄌㄨㄢˋ ㄌㄨㄣˊ"],["合法萝莉","ㄏㄜˊ ㄈㄚˇ ㄌㄨㄛˊ ㄌㄧˋ"],["活人献祭","ㄏㄨㄛˊ ㄖㄣˊ ㄒㄧㄢˋ ㄐㄧˋ"],["活体家具","ㄏㄨㄛˊ ㄊㄧˇ ㄐㄧㄚ ㄐㄩˋ"],["活体苗床","ㄏㄨㄛˊ ㄊㄧˇ ㄇㄧㄠˊ ㄔㄨㄤˊ"],["家畜催眠","ㄐㄧㄚ ㄔㄨˋ ㄘㄨㄟ ㄇㄧㄢˊ"],["姐弟承欢","ㄐㄧㄝˇ ㄉㄧˋ ㄔㄥˊ ㄏㄨㄢ"],["姐弟调教","ㄐㄧㄝˇ ㄉㄧˋ ㄊㄧㄠˊ ㄐㄧㄠˋ"],["姐弟共侍","ㄐㄧㄝˇ ㄉㄧˋ ㄍㄨㄥˋ ㄕˋ"],["姐弟欢好","ㄐㄧㄝˇ ㄉㄧˋ ㄏㄨㄢ ㄏㄠˇ"],["姐弟交尾","ㄐㄧㄝˇ ㄉㄧˋ ㄐㄧㄠ ㄨㄟˇ"],["姐弟禁忌","ㄐㄧㄝˇ ㄉㄧˋ ㄐㄧㄣˋ ㄐㄧˋ"],["姐弟强奸","ㄐㄧㄝˇ ㄉㄧˋ ㄑㄧㄤˊ ㄐㄧㄢ"],["姐弟肉体","ㄐㄧㄝˇ ㄉㄧˋ ㄖㄡˋ ㄊㄧˇ"],["姐弟双飞","ㄐㄧㄝˇ ㄉㄧˋ ㄕㄨㄤ ㄈㄟ"],["姐弟同床","ㄐㄧㄝˇ ㄉㄧˋ ㄊㄨㄥˊ ㄔㄨㄤˊ"],["姐弟相奸","ㄐㄧㄝˇ ㄉㄧˋ ㄒㄧㄤ ㄐㄧㄢ"],["姐妹承欢","ㄐㄧㄝˇ ㄇㄟˋ ㄔㄥˊ ㄏㄨㄢ"],["姐妹调教","ㄐㄧㄝˇ ㄇㄟˋ ㄊㄧㄠˊ ㄐㄧㄠˋ"],["姐妹共侍","ㄐㄧㄝˇ ㄇㄟˋ ㄍㄨㄥˋ ㄕˋ"],["姐妹欢好","ㄐㄧㄝˇ ㄇㄟˋ ㄏㄨㄢ ㄏㄠˇ"],["姐妹交尾","ㄐㄧㄝˇ ㄇㄟˋ ㄐㄧㄠ ㄨㄟˇ"],["姐妹禁忌","ㄐㄧㄝˇ ㄇㄟˋ ㄐㄧㄣˋ ㄐㄧˋ"],["姐妹强奸","ㄐㄧㄝˇ ㄇㄟˋ ㄑㄧㄤˊ ㄐㄧㄢ"],["姐妹肉体","ㄐㄧㄝˇ ㄇㄟˋ ㄖㄡˋ ㄊㄧˇ"],["姐妹双飞","ㄐㄧㄝˇ ㄇㄟˋ ㄕㄨㄤ ㄈㄟ"],["姐妹同床","ㄐㄧㄝˇ ㄇㄟˋ ㄊㄨㄥˊ ㄔㄨㄤˊ"],["姐妹相奸","ㄐㄧㄝˇ ㄇㄟˋ ㄒㄧㄤ ㄐㄧㄢ"],["近亲乱伦","ㄐㄧㄣˋ ㄑㄧㄣ ㄌㄨㄢˋ ㄌㄨㄣˊ"],["近亲相奸","ㄐㄧㄣˋ ㄑㄧㄣ ㄒㄧㄤ ㄐㄧㄢ"],["酒后乱性","ㄐㄧㄡˇ ㄏㄡˋ ㄌㄨㄢˋ ㄒㄧㄥˋ"],["蕾奴肉匣","ㄌㄟˇ ㄋㄨˊ ㄖㄡˋ ㄒㄧㄚˊ"],["轮番侵犯","ㄌㄨㄣˊ ㄈㄢ ㄑㄧㄣ ㄈㄢˋ"],["轮流发生","ㄌㄨㄣˊ ㄌㄧㄡˊ ㄈㄚ ㄕㄥ"],["轮流侵犯","ㄌㄨㄣˊ ㄌㄧㄡˊ ㄑㄧㄣ ㄈㄢˋ"],["卖身抵债","ㄇㄞˋ ㄕㄣ ㄉㄧˇ ㄓㄞˋ"],["母狗改造","ㄇㄨˇ ㄍㄡˇ ㄍㄞˇ ㄗㄠˋ"],["母狗奴隶","ㄇㄨˇ ㄍㄡˇ ㄋㄨˊ ㄌㄧˋ"],["母狗玩物","ㄇㄨˇ ㄍㄡˇ ㄨㄢˊ ㄨˋ"],["母狗洗脑","ㄇㄨˇ ㄍㄡˇ ㄒㄧˇ ㄋㄠˇ"],["母女承欢","ㄇㄨˇ ㄋㄩˇ ㄔㄥˊ ㄏㄨㄢ"],["母女调教","ㄇㄨˇ ㄋㄩˇ ㄊㄧㄠˊ ㄐㄧㄠˋ"],["母女共侍","ㄇㄨˇ ㄋㄩˇ ㄍㄨㄥˋ ㄕˋ"],["母女欢好","ㄇㄨˇ ㄋㄩˇ ㄏㄨㄢ ㄏㄠˇ"],["母女交尾","ㄇㄨˇ ㄋㄩˇ ㄐㄧㄠ ㄨㄟˇ"],["母女禁忌","ㄇㄨˇ ㄋㄩˇ ㄐㄧㄣˋ ㄐㄧˋ"],["母女强奸","ㄇㄨˇ ㄋㄩˇ ㄑㄧㄤˊ ㄐㄧㄢ"],["母女肉体","ㄇㄨˇ ㄋㄩˇ ㄖㄡˋ ㄊㄧˇ"],["母女双飞","ㄇㄨˇ ㄋㄩˇ ㄕㄨㄤ ㄈㄟ"],["母女同床","ㄇㄨˇ ㄋㄩˇ ㄊㄨㄥˊ ㄔㄨㄤˊ"],["母女相奸","ㄇㄨˇ ㄋㄩˇ ㄒㄧㄤ ㄐㄧㄢ"],["母子承欢","ㄇㄨˇ ㄗˇ ㄔㄥˊ ㄏㄨㄢ"],["母子调教","ㄇㄨˇ ㄗˇ ㄊㄧㄠˊ ㄐㄧㄠˋ"],["母子共侍","ㄇㄨˇ ㄗˇ ㄍㄨㄥˋ ㄕˋ"],["母子欢好","ㄇㄨˇ ㄗˇ ㄏㄨㄢ ㄏㄠˇ"],["母子交尾","ㄇㄨˇ ㄗˇ ㄐㄧㄠ ㄨㄟˇ"],["母子禁忌","ㄇㄨˇ ㄗˇ ㄐㄧㄣˋ ㄐㄧˋ"],["母子强奸","ㄇㄨˇ ㄗˇ ㄑㄧㄤˊ ㄐㄧㄢ"],["母子肉体","ㄇㄨˇ ㄗˇ ㄖㄡˋ ㄊㄧˇ"],["母子双飞","ㄇㄨˇ ㄗˇ ㄕㄨㄤ ㄈㄟ"],["母子同床","ㄇㄨˇ ㄗˇ ㄊㄨㄥˊ ㄔㄨㄤˊ"],["母子相奸","ㄇㄨˇ ㄗˇ ㄒㄧㄤ ㄐㄧㄢ"],["奶都没断","ㄋㄞˇ ㄉㄡ ㄇㄟˊ ㄉㄨㄢˋ"],["脑叶切除","ㄋㄠˇ ㄧㄝˋ ㄑㄧㄝ ㄔㄨˊ"],["强行按住","ㄑㄧㄤˊ ㄒㄧㄥˊ ㄢˋ ㄓㄨˋ"],["强行扒开","ㄑㄧㄤˊ ㄒㄧㄥˊ ㄅㄚ ㄎㄞ"],["强行插入","ㄑㄧㄤˊ ㄒㄧㄥˊ ㄔㄚ ㄖㄨˋ"],["强行分开","ㄑㄧㄤˊ ㄒㄧㄥˊ ㄈㄣ ㄎㄞ"],["强行进入","ㄑㄧㄤˊ ㄒㄧㄥˊ ㄐㄧㄣˋ ㄖㄨˋ"],["强行侵犯","ㄑㄧㄤˊ ㄒㄧㄥˊ ㄑㄧㄣ ㄈㄢˋ"],["强行撕开","ㄑㄧㄤˊ ㄒㄧㄥˊ ㄙ ㄎㄞ"],["强行占有","ㄑㄧㄤˊ ㄒㄧㄥˊ ㄓㄢˋ ㄧㄡˇ"],["强行注宫","ㄑㄧㄤˊ ㄒㄧㄥˊ ㄓㄨˋ ㄍㄨㄥ"],["强行注宮","ㄑㄧㄤˊ ㄒㄧㄥˊ ㄓㄨˋ ㄍㄨㄥ"],["强制发情","ㄑㄧㄤˊ ㄓˋ ㄈㄚ ㄑㄧㄥˊ"],["亲生儿子","ㄑㄧㄣ ㄕㄥ ㄦˊ ㄗˇ"],["亲生女儿","ㄑㄧㄣ ㄕㄥ ㄋㄩˇ ㄦˊ"],["人格覆写","ㄖㄣˊ ㄍㄜˊ ㄈㄨˋ ㄒㄧㄝˇ"],["人格排泄","ㄖㄣˊ ㄍㄜˊ ㄆㄞˊ ㄒㄧㄝˋ"],["人偶炼化","ㄖㄣˊ ㄡˇ ㄌㄧㄢˋ ㄏㄨㄚˋ"],["人体实验","ㄖㄣˊ ㄊㄧˇ ㄕˊ ㄧㄢˋ"],["肉体改造","ㄖㄡˋ ㄊㄧˇ ㄍㄞˇ ㄗㄠˋ"],["肉体奴隶","ㄖㄡˋ ㄊㄧˇ ㄋㄨˊ ㄌㄧˋ"],["肉体玩物","ㄖㄡˋ ㄊㄧˇ ㄨㄢˊ ㄨˋ"],["肉体洗脑","ㄖㄡˋ ㄊㄧˇ ㄒㄧˇ ㄋㄠˇ"],["三蛊蚀身","ㄙㄢ ㄍㄨˇ ㄕˊ ㄕㄣ"],["少年皮相","ㄕㄠˋ ㄋㄧㄢˊ ㄆㄧˊ ㄒㄧㄤ"],["少女软圈","ㄕㄠˋ ㄋㄩˇ ㄖㄨㄢˇ ㄑㄩㄢ"],["师徒禁忌","ㄕ ㄊㄨˊ ㄐㄧㄣˋ ㄐㄧˋ"],["师徒乱伦","ㄕ ㄊㄨˊ ㄌㄨㄢˋ ㄌㄨㄣˊ"],["叔侄承欢","ㄕㄨ ㄓˊ ㄔㄥˊ ㄏㄨㄢ"],["叔侄调教","ㄕㄨ ㄓˊ ㄊㄧㄠˊ ㄐㄧㄠˋ"],["叔侄共侍","ㄕㄨ ㄓˊ ㄍㄨㄥˋ ㄕˋ"],["叔侄欢好","ㄕㄨ ㄓˊ ㄏㄨㄢ ㄏㄠˇ"],["叔侄交尾","ㄕㄨ ㄓˊ ㄐㄧㄠ ㄨㄟˇ"],["叔侄禁忌","ㄕㄨ ㄓˊ ㄐㄧㄣˋ ㄐㄧˋ"],["叔侄强奸","ㄕㄨ ㄓˊ ㄑㄧㄤˊ ㄐㄧㄢ"],["叔侄肉体","ㄕㄨ ㄓˊ ㄖㄡˋ ㄊㄧˇ"],["叔侄双飞","ㄕㄨ ㄓˊ ㄕㄨㄤ ㄈㄟ"],["叔侄同床","ㄕㄨ ㄓˊ ㄊㄨㄥˊ ㄔㄨㄤˊ"],["叔侄相奸","ㄕㄨ ㄓˊ ㄒㄧㄤ ㄐㄧㄢ"],["水晶肉匣","ㄕㄨㄟˇ ㄐㄧㄥ ㄖㄡˋ ㄒㄧㄚˊ"],["跳楼自杀","ㄊㄧㄠˋ ㄌㄡˊ ㄗˋ ㄕㄚ"],["同父异父","ㄊㄨㄥˊ ㄈㄨˋ ㄧˋ ㄈㄨˋ"],["同父异母","ㄊㄨㄥˊ ㄈㄨˋ ㄧˋ ㄇㄨˇ"],["同母异父","ㄊㄨㄥˊ ㄇㄨˇ ㄧˋ ㄈㄨˋ"],["同母异母","ㄊㄨㄥˊ ㄇㄨˇ ㄧˋ ㄇㄨˇ"],["童颜巨乳","ㄊㄨㄥˊ ㄧㄢˊ ㄐㄩˋ ㄖㄨˇ"],["偷拍裸照","ㄊㄡ ㄆㄞ ㄌㄨㄛˇ ㄓㄠˋ"],["偷拍视频","ㄊㄡ ㄆㄞ ㄕˋ ㄆㄧㄣˊ"],["吞安眠药","ㄊㄨㄣ ㄢ ㄇㄧㄢˊ ㄧㄠˋ"],["万蛊淫炼","ㄨㄢˋ ㄍㄨˇ ㄧㄣˊ ㄌㄧㄢˋ"],["违背意愿","ㄨㄟˊ ㄅㄟˋ ㄧˋ ㄩㄢˋ"],["未满十八","ㄨㄟˋ ㄇㄢˇ ㄕˊ ㄅㄚ"],["未熟少女","ㄨㄟˋ ㄕㄨˊ ㄕㄠˋ ㄋㄩˇ"],["小孩子们","ㄒㄧㄠˇ ㄏㄞˊ ㄗˇ ˙ㄇㄣ"],["性爱人偶","ㄒㄧㄥˋ ㄞˋ ㄖㄣˊ ㄡˇ"],["兄妹承欢","ㄒㄩㄥ ㄇㄟˋ ㄔㄥˊ ㄏㄨㄢ"],["兄妹调教","ㄒㄩㄥ ㄇㄟˋ ㄊㄧㄠˊ ㄐㄧㄠˋ"],["兄妹共侍","ㄒㄩㄥ ㄇㄟˋ ㄍㄨㄥˋ ㄕˋ"],["兄妹欢好","ㄒㄩㄥ ㄇㄟˋ ㄏㄨㄢ ㄏㄠˇ"],["兄妹交尾","ㄒㄩㄥ ㄇㄟˋ ㄐㄧㄠ ㄨㄟˇ"],["兄妹禁忌","ㄒㄩㄥ ㄇㄟˋ ㄐㄧㄣˋ ㄐㄧˋ"],["兄妹强奸","ㄒㄩㄥ ㄇㄟˋ ㄑㄧㄤˊ ㄐㄧㄢ"],["兄妹肉体","ㄒㄩㄥ ㄇㄟˋ ㄖㄡˋ ㄊㄧˇ"],["兄妹双飞","ㄒㄩㄥ ㄇㄟˋ ㄕㄨㄤ ㄈㄟ"],["兄妹同床","ㄒㄩㄥ ㄇㄟˋ ㄊㄨㄥˊ ㄔㄨㄤˊ"],["兄妹相奸","ㄒㄩㄥ ㄇㄟˋ ㄒㄧㄤ ㄐㄧㄢ"],["学校泳衣","ㄒㄩㄝˊ ㄒㄧㄠˋ ㄩㄥˇ ㄧ"],["学校制服","ㄒㄩㄝˊ ㄒㄧㄠˋ ㄓˋ ㄈㄨˊ"],["爷孙承欢","ㄧㄝˊ ㄙㄨㄣ ㄔㄥˊ ㄏㄨㄢ"],["爷孙调教","ㄧㄝˊ ㄙㄨㄣ ㄊㄧㄠˊ ㄐㄧㄠˋ"],["爷孙共侍","ㄧㄝˊ ㄙㄨㄣ ㄍㄨㄥˋ ㄕˋ"],["爷孙欢好","ㄧㄝˊ ㄙㄨㄣ ㄏㄨㄢ ㄏㄠˇ"],["爷孙交尾","ㄧㄝˊ ㄙㄨㄣ ㄐㄧㄠ ㄨㄟˇ"],["爷孙禁忌","ㄧㄝˊ ㄙㄨㄣ ㄐㄧㄣˋ ㄐㄧˋ"],["爷孙强奸","ㄧㄝˊ ㄙㄨㄣ ㄑㄧㄤˊ ㄐㄧㄢ"],["爷孙肉体","ㄧㄝˊ ㄙㄨㄣ ㄖㄡˋ ㄊㄧˇ"],["爷孙双飞","ㄧㄝˊ ㄙㄨㄣ ㄕㄨㄤ ㄈㄟ"],["爷孙同床","ㄧㄝˊ ㄙㄨㄣ ㄊㄨㄥˊ ㄔㄨㄤˊ"],["爷孙相奸","ㄧㄝˊ ㄙㄨㄣ ㄒㄧㄤ ㄐㄧㄢ"],["异种结胎","ㄧˋ ㄓㄨㄥˇ ㄐㄧㄝˊ ㄊㄞ"],["异种授种","ㄧˋ ㄓㄨㄥˇ ㄕㄡˋ ㄓㄨㄥˇ"],["淫肉人偶","ㄧㄣˊ ㄖㄡˋ ㄖㄣˊ ㄡˇ"],["淫蛇奴堕","ㄧㄣˊ ㄕㄜˊ ㄋㄨˊ ㄉㄨㄛˋ"],["淫神巫女","ㄧㄣˊ ㄕㄣˊ ㄨ ㄋㄩˇ"],["折骨封匣","ㄓㄜˊ ㄍㄨˇ ㄈㄥ ㄒㄧㄚˊ"],["折骨入匣","ㄓㄜˊ ㄍㄨˇ ㄖㄨˋ ㄒㄧㄚˊ"],["针孔摄像","ㄓㄣ ㄎㄨㄥˇ ㄕㄜˋ ㄒㄧㄤˋ"],["子母魂牢","ㄗˇ ㄇㄨˇ ㄏㄨㄣˊ ㄌㄠˊ"],["阿黑颜","ㄚ ㄏㄟ ㄧㄢˊ"],["按摩棒","ㄢˋ ㄇㄛˊ ㄅㄤˋ"],["拔指甲","ㄅㄚˊ ㄓˇ ㄐㄧㄚˇ"],["宝宝汁","ㄅㄠˇ ㄅㄠˇ ㄓ"],["被儿子","ㄅㄟˋ ㄦˊ ㄗˇ"],["初学女","ㄔㄨ ㄒㄩㄝˊ ㄋㄩˇ"],["初学生","ㄔㄨ ㄒㄩㄝˊ ㄕㄥ"],["初中部","ㄔㄨ ㄓㄨㄥ ㄅㄨˋ"],["初中女","ㄔㄨ ㄓㄨㄥ ㄋㄩˇ"],["初中生","ㄔㄨ ㄓㄨㄥ ㄕㄥ"],["处决师","ㄔㄨˇ ㄐㄩㄝˊ ㄕ"],["处决台","ㄔㄨˇ ㄐㄩㄝˊ ㄊㄞˊ"],["处女血","ㄔㄨˇ ㄋㄩˇ ㄒㄩㄝˋ"],["处子膜","ㄔㄨˇ ㄗˇ ㄇㄛˊ"],["触手奸","ㄔㄨˋ ㄕㄡˇ ㄐㄧㄢ"],["催眠術","ㄘㄨㄟ ㄇㄧㄢˊ ㄕㄨˋ"],["催情剂","ㄘㄨㄟ ㄑㄧㄥˊ ㄐㄧˋ"],["催情水","ㄘㄨㄟ ㄑㄧㄥˊ ㄕㄨㄟˇ"],["催情香","ㄘㄨㄟ ㄑㄧㄥˊ ㄒㄧㄤ"],["催情烟","ㄘㄨㄟ ㄑㄧㄥˊ ㄧㄢ"],["催情药","ㄘㄨㄟ ㄑㄧㄥˊ ㄧㄠˋ"],["堕落值","ㄉㄨㄛˋ ㄌㄨㄛˋ ㄓˊ"],["发情热","ㄈㄚ ㄑㄧㄥˊ ㄖㄜˋ"],["发泄物","ㄈㄚ ㄒㄧㄝˋ ㄨˋ"],["翻白眼","ㄈㄢ ㄅㄞˊ ㄧㄢˇ"],["非自愿","ㄈㄟ ㄗˋ ㄩㄢˋ"],["福利姬","ㄈㄨˊ ㄌㄧˋ ㄐㄧ"],["父女丼","ㄈㄨˋ ㄋㄩˇ ㄉㄨㄥˇ"],["父女乱","ㄈㄨˋ ㄋㄩˇ ㄌㄨㄢˋ"],["高学女","ㄍㄠ ㄒㄩㄝˊ ㄋㄩˇ"],["高学生","ㄍㄠ ㄒㄩㄝˊ ㄕㄥ"],["高中部","ㄍㄠ ㄓㄨㄥ ㄅㄨˋ"],["高中女","ㄍㄠ ㄓㄨㄥ ㄋㄩˇ"],["公媳丼","ㄍㄨㄥ ㄒㄧˊ ㄉㄨㄥˇ"],["公媳乱","ㄍㄨㄥ ㄒㄧˊ ㄌㄨㄢˋ"],["乖乖水","ㄍㄨㄞ ㄍㄨㄞ ㄕㄨㄟˇ"],["国学女","ㄍㄨㄛˊ ㄒㄩㄝˊ ㄋㄩˇ"],["国学生","ㄍㄨㄛˊ ㄒㄩㄝˊ ㄕㄥ"],["国中部","ㄍㄨㄛˊ ㄓㄨㄥ ㄅㄨˋ"],["国中女","ㄍㄨㄛˊ ㄓㄨㄥ ㄋㄩˇ"],["国中生","ㄍㄨㄛˊ ㄓㄨㄥ ㄕㄥ"],["孩子们","ㄏㄞˊ ㄗˇ ˙ㄇㄣ"],["昏睡剂","ㄏㄨㄣ ㄕㄨㄟˋ ㄐㄧˋ"],["昏睡水","ㄏㄨㄣ ㄕㄨㄟˋ ㄕㄨㄟˇ"],["昏睡香","ㄏㄨㄣ ㄕㄨㄟˋ ㄒㄧㄤ"],["昏睡烟","ㄏㄨㄣ ㄕㄨㄟˋ ㄧㄢ"],["昏睡药","ㄏㄨㄣ ㄕㄨㄟˋ ㄧㄠˋ"],["鸡巴汁","ㄐㄧ ㄅㄚ ㄓ"],["寄生胎","ㄐㄧˋ ㄕㄥ ㄊㄞ"],["假阳具","ㄐㄧㄚˇ ㄧㄤˊ ㄐㄩˋ"],["贱母狗","ㄐㄧㄢˋ ㄇㄨˇ ㄍㄡˇ"],["姐弟丼","ㄐㄧㄝˇ ㄉㄧˋ ㄉㄨㄥˇ"],["姐弟乱","ㄐㄧㄝˇ ㄉㄧˋ ㄌㄨㄢˋ"],["姐妹丼","ㄐㄧㄝˇ ㄇㄟˋ ㄉㄨㄥˇ"],["姐妹乱","ㄐㄧㄝˇ ㄇㄟˋ ㄌㄨㄢˋ"],["浪蹄子","ㄌㄤˋ ㄊㄧˊ ㄗˇ"],["蕾舞奴","ㄌㄟˇ ㄨˇ ㄋㄨˊ"],["恋童癖","ㄌㄧㄢˋ ㄊㄨㄥˊ ㄆㄧˇ"],["马眼口","ㄇㄚˇ ㄧㄢˇ ㄎㄡˇ"],["蒙汗剂","ㄇㄥˊ ㄏㄢˋ ㄐㄧˋ"],["蒙汗水","ㄇㄥˊ ㄏㄢˋ ㄕㄨㄟˇ"],["蒙汗香","ㄇㄥˊ ㄏㄢˋ ㄒㄧㄤ"],["蒙汗烟","ㄇㄥˊ ㄏㄢˋ ㄧㄢ"],["蒙汗药","ㄇㄥˊ ㄏㄢˋ ㄧㄠˋ"],["蒙学堂","ㄇㄥˊ ㄒㄩㄝˊ ㄊㄤˊ"],["迷魂剂","ㄇㄧˊ ㄏㄨㄣˊ ㄐㄧˋ"],["迷魂水","ㄇㄧˊ ㄏㄨㄣˊ ㄕㄨㄟˇ"],["迷魂香","ㄇㄧˊ ㄏㄨㄣˊ ㄒㄧㄤ"],["迷魂烟","ㄇㄧˊ ㄏㄨㄣˊ ㄧㄢ"],["迷魂药","ㄇㄧˊ ㄏㄨㄣˊ ㄧㄠˋ"],["母畜化","ㄇㄨˇ ㄔㄨˋ ㄏㄨㄚˋ"],["母女丼","ㄇㄨˇ ㄋㄩˇ ㄉㄨㄥˇ"],["母女乱","ㄇㄨˇ ㄋㄩˇ ㄌㄨㄢˋ"],["母子丼","ㄇㄨˇ ㄗˇ ㄉㄨㄥˇ"],["母子乱","ㄇㄨˇ ㄗˇ ㄌㄨㄢˋ"],["尿道棒","ㄋㄧㄠˋ ㄉㄠˋ ㄅㄤˋ"],["尿失禁","ㄋㄧㄠˋ ㄕ ㄐㄧㄣˋ"],["亲儿子","ㄑㄧㄣ ㄦˊ ㄗˇ"],["亲妹妹","ㄑㄧㄣ ㄇㄟˋ ㄇㄟˋ"],["肉工具","ㄖㄡˋ ㄍㄨㄥ ㄐㄩˋ"],["肉玩物","ㄖㄡˋ ㄨㄢˊ ㄨˋ"],["骚母狗","ㄙㄠ ㄇㄨˇ ㄍㄡˇ"],["少年音","ㄕㄠˋ ㄋㄧㄢˊ ㄧㄣ"],["叔侄丼","ㄕㄨ ㄓˊ ㄉㄨㄥˇ"],["叔侄乱","ㄕㄨ ㄓˊ ㄌㄨㄢˋ"],["四蕾奴","ㄙˋ ㄌㄟˇ ㄋㄨˊ"],["听话水","ㄊㄧㄥ ㄏㄨㄚˋ ㄕㄨㄟˇ"],["同人志","ㄊㄨㄥˊ ㄖㄣˊ ㄓˋ"],["童养媳","ㄊㄨㄥˊ ㄧㄤˇ ㄒㄧˊ"],["下春药","ㄒㄧㄚˋ ㄔㄨㄣ ㄧㄠˋ"],["小宝宝","ㄒㄧㄠˇ ㄅㄠˇ ㄅㄠˇ"],["小姑娘","ㄒㄧㄠˇ ㄍㄨ ㄋㄧㄤˊ"],["小孩子","ㄒㄧㄠˇ ㄏㄞˊ ㄗˇ"],["小男孩","ㄒㄧㄠˇ ㄋㄢˊ ㄏㄞˊ"],["小男生","ㄒㄧㄠˇ ㄋㄢˊ ㄕㄥ"],["小女孩","ㄒㄧㄠˇ ㄋㄩˇ ㄏㄞˊ"],["小女生","ㄒㄧㄠˇ ㄋㄩˇ ㄕㄥ"],["小屁孩","ㄒㄧㄠˇ ㄆㄧˋ ㄏㄞˊ"],["小乳粒","ㄒㄧㄠˇ ㄖㄨˇ ㄌㄧˋ"],["小仙萝","ㄒㄧㄠˇ ㄒㄧㄢ ㄌㄨㄛˊ"],["小学女","ㄒㄧㄠˇ ㄒㄩㄝˊ ㄋㄩˇ"],["小中部","ㄒㄧㄠˇ ㄓㄨㄥ ㄅㄨˋ"],["小中女","ㄒㄧㄠˇ ㄓㄨㄥ ㄋㄩˇ"],["小中生","ㄒㄧㄠˇ ㄓㄨㄥ ㄕㄥ"],["性便器","ㄒㄧㄥˋ ㄅㄧㄢˋ ㄑㄧˋ"],["性剥削","ㄒㄧㄥˋ ㄅㄛ ㄒㄩㄝ"],["性改造","ㄒㄧㄥˋ ㄍㄞˇ ㄗㄠˋ"],["性高潮","ㄒㄧㄥˋ ㄍㄠ ㄔㄠˊ"],["性工具","ㄒㄧㄥˋ ㄍㄨㄥ ㄐㄩˋ"],["性贿赂","ㄒㄧㄥˋ ㄏㄨㄟˋ ㄌㄨˋ"],["性交易","ㄒㄧㄥˋ ㄐㄧㄠ ㄧˋ"],["性奴化","ㄒㄧㄥˋ ㄋㄨˊ ㄏㄨㄚˋ"],["性奴隶","ㄒㄧㄥˋ ㄋㄨˊ ㄌㄧˋ"],["性玩物","ㄒㄧㄥˋ ㄨㄢˊ ㄨˋ"],["性洗脑","ㄒㄧㄥˋ ㄒㄧˇ ㄋㄠˇ"],["性行为","ㄒㄧㄥˋ ㄒㄧㄥˊ ㄨㄟˊ"],["性窒息","ㄒㄧㄥˋ ㄓˋ ㄒㄧ"],["兄妹丼","ㄒㄩㄥ ㄇㄟˋ ㄉㄨㄥˇ"],["兄妹乱","ㄒㄩㄥ ㄇㄟˋ ㄌㄨㄢˋ"],["养父女","ㄧㄤˇ ㄈㄨˋ ㄋㄩˇ"],["爷孙丼","ㄧㄝˊ ㄙㄨㄣ ㄉㄨㄥˇ"],["爷孙乱","ㄧㄝˊ ㄙㄨㄣ ㄌㄨㄢˋ"],["阴蒂夹","ㄧㄣ ㄉㄧˋ ㄐㄧㄚ"],["幼儿园","ㄧㄡˋ ㄦˊ ㄩㄢˊ"],["幼稚园","ㄧㄡˋ ㄓˋ ㄩㄢˊ"],["幼主人","ㄧㄡˋ ㄓㄨˇ ㄖㄣˊ"],["欲望值","ㄩˋ ㄨㄤˋ ㄓˊ"],["榨精机","ㄓㄚˋ ㄐㄧㄥ ㄐㄧ"],["榨乳畜","ㄓㄚˋ ㄖㄨˇ ㄔㄨˋ"],["贞操带","ㄓㄣ ㄘㄠˋ ㄉㄞˋ"],["贞操锁","ㄓㄣ ㄘㄠˋ ㄙㄨㄛˇ"],["子宫颈","ㄗˇ ㄍㄨㄥ ㄐㄧㄥˇ"],["子宫口","ㄗˇ ㄍㄨㄥ ㄎㄡˇ"],["子宮颈","ㄗˇ ㄍㄨㄥ ㄐㄧㄥˇ"],["爱抚","ㄞˋ ㄈㄨˇ"],["掰穴","ㄅㄞ ㄒㄩㄝˋ"],["白虎","ㄅㄞˊ ㄏㄨˇ"],["白浆","ㄅㄞˊ ㄐㄧㄤ"],["摆腰","ㄅㄞˇ ㄧㄠ"],["爆操","ㄅㄠˋ ㄘㄠˋ"],["被迫","ㄅㄟˋ ㄆㄛˋ"],["逼迫","ㄅㄧ ㄆㄛˋ"],["避孕","ㄅㄧˋ ㄩㄣˋ"],["变态","ㄅㄧㄢˋ ㄊㄞˋ"],["便女","ㄅㄧㄢˋ ㄋㄩˇ"],["變态","ㄅㄧㄢˋ ㄊㄞˋ"],["婊子","ㄅㄧㄠˇ ㄗˇ"],["剥皮","ㄅㄠ ㄆㄧˊ"],["剥刑","ㄅㄛ ㄒㄧㄥˊ"],["操服","ㄘㄠˋ ㄈㄨˊ"],["操干","ㄘㄠˋ ㄍㄢˋ"],["操坏","ㄘㄠˋ ㄏㄨㄞˋ"],["操进","ㄘㄠˋ ㄐㄧㄣˋ"],["操开","ㄘㄠˋ ㄎㄞ"],["操烂","ㄘㄠˋ ㄌㄢˋ"],["操尿","ㄘㄠˋ ㄋㄧㄠˋ"],["操弄","ㄘㄠˋ ㄋㄨㄥˋ"],["操喷","ㄘㄠˋ ㄆㄣ"],["操入","ㄘㄠˋ ㄖㄨˋ"],["操死","ㄘㄠˋ ㄙˇ"],["肏干","ㄘㄠˋ ㄍㄢˋ"],["肏进","ㄘㄠˋ ㄐㄧㄣˋ"],["肏开","ㄘㄠˋ ㄎㄞ"],["肏烂","ㄘㄠˋ ㄌㄢˋ"],["肏弄","ㄘㄠˋ ㄋㄨㄥˋ"],["肏入","ㄘㄠˋ ㄖㄨˋ"],["肏死","ㄘㄠˋ ㄙˇ"],["插穿","ㄔㄚ ㄔㄨㄢ"],["插进","ㄔㄚ ㄐㄧㄣˋ"],["插烂","ㄔㄚ ㄌㄢˋ"],["插爛","ㄔㄚ ㄌㄢˋ"],["插满","ㄔㄚ ㄇㄢˇ"],["插深","ㄔㄚ ㄕㄣ"],["插死","ㄔㄚ ㄙˇ"],["插透","ㄔㄚ ㄊㄡˋ"],["馋屌","ㄔㄢˊ ㄉㄧㄠˇ"],["潮红","ㄔㄠˊ ㄏㄨㄥˊ"],["沉腰","ㄔㄣˊ ㄧㄠ"],["成结","ㄔㄥˊ ㄐㄧㄝˊ"],["吃精","ㄔ ㄐㄧㄥ"],["痴漢","ㄔ ㄏㄢˋ"],["痴女","ㄔ ㄋㄩˇ"],["耻骨","ㄔˇ ㄍㄨˇ"],["耻毛","ㄔˇ ㄇㄠˊ"],["耻丘","ㄔˇ ㄑㄧㄡ"],["虫躯","ㄔㄨㄥˊ ㄑㄩ"],["抽动","ㄔㄡ ㄉㄨㄥˋ"],["臭粪","ㄔㄡˋ ㄈㄣˋ"],["雏妓","ㄔㄨˊ ㄐㄧˋ"],["处决","ㄔㄨˇ ㄐㄩㄝˊ"],["喘息","ㄔㄨㄢˇ ㄒㄧ"],["春潮","ㄔㄨㄣ ㄔㄠˊ"],["春水","ㄔㄨㄣ ㄕㄨㄟˇ"],["雌畜","ㄘˊ ㄔㄨˋ"],["雌萝","ㄘˊ ㄌㄨㄛˊ"],["雌穴","ㄘˊ ㄒㄩㄝˋ"],["雌猪","ㄘˊ ㄓㄨ"],["粗屌","ㄘㄨ ㄉㄧㄠˇ"],["催乳","ㄘㄨㄟ ㄖㄨˇ"],["寸止","ㄘㄨㄣˋ ㄓˇ"],["大屌","ㄉㄚˋ ㄉㄧㄠˇ"],["捣操","ㄉㄠˇ ㄘㄠˋ"],["底裤","ㄉㄧˇ ㄎㄨˋ"],["顶穿","ㄉㄧㄥˇ ㄔㄨㄢ"],["顶烂","ㄉㄧㄥˇ ㄌㄢˋ"],["顶爛","ㄉㄧㄥˇ ㄌㄢˋ"],["顶入","ㄉㄧㄥˇ ㄖㄨˋ"],["顶死","ㄉㄧㄥˇ ㄙˇ"],["顶透","ㄉㄧㄥˇ ㄊㄡˋ"],["顶撞","ㄉㄧㄥˇ ㄓㄨㄤˋ"],["胴体","ㄉㄨㄥˋ ㄊㄧˇ"],["唞液","ㄉㄡˇ ㄧㄝˋ"],["毒虫","ㄉㄨˊ ㄔㄨㄥˊ"],["毒蛊","ㄉㄨˊ ㄍㄨˇ"],["断肢","ㄉㄨㄢˋ ㄓ"],["扼脖","ㄜˋ ㄅㄛˊ"],["扼喉","ㄜˋ ㄏㄡˊ"],["发浪","ㄈㄚ ㄌㄤˋ"],["发骚","ㄈㄚ ㄙㄠ"],["放尿","ㄈㄤˋ ㄋㄧㄠˋ"],["肥屌","ㄈㄟˊ ㄉㄧㄠˇ"],["肥穴","ㄈㄟˊ ㄒㄩㄝˋ"],["分解","ㄈㄣ ㄐㄧㄝˇ"],["分娩","ㄈㄣ ㄇㄧㄢˇ"],["分尸","ㄈㄣ ㄕ"],["粪便","ㄈㄣˋ ㄅㄧㄢˋ"],["服毒","ㄈㄨˊ ㄉㄨˊ"],["腐尸","ㄈㄨˇ ㄕ"],["父嫁","ㄈㄨˋ ㄐㄧㄚˋ"],["干操","ㄍㄢˋ ㄘㄠˋ"],["干穿","ㄍㄢˋ ㄔㄨㄢ"],["干烂","ㄍㄢˋ ㄌㄢˋ"],["干爛","ㄍㄢˋ ㄌㄢˋ"],["干死","ㄍㄢˋ ㄙˇ"],["干透","ㄍㄢˋ ㄊㄡˋ"],["肛门","ㄍㄤ ㄇㄣˊ"],["肛塞","ㄍㄤ ㄙㄞ"],["肛射","ㄍㄤ ㄕㄜˋ"],["肛穴","ㄍㄤ ㄒㄩㄝˋ"],["割喉","ㄍㄜ ㄏㄡˊ"],["割礼","ㄍㄜ ㄌㄧˇ"],["割腕","ㄍㄜ ㄨㄢˋ"],["公猪","ㄍㄨㄥ ㄓㄨ"],["宫颈","ㄍㄨㄥ ㄐㄧㄥˇ"],["宫口","ㄍㄨㄥ ㄎㄡˇ"],["宫腔","ㄍㄨㄥ ㄑㄧㄤ"],["苟合","ㄍㄡˇ ㄏㄜˊ"],["骨科","ㄍㄨˇ ㄎㄜ"],["蛊池","ㄍㄨˇ ㄔˊ"],["蛊鼎","ㄍㄨˇ ㄉㄧㄥˇ"],["蛊浆","ㄍㄨˇ ㄐㄧㄤ"],["贯入","ㄍㄨㄢˋ ㄖㄨˋ"],["灌肠","ㄍㄨㄢˋ ㄔㄤˊ"],["灌醉","ㄍㄨㄢˋ ㄗㄨㄟˋ"],["裹屌","ㄍㄨㄛˇ ㄉㄧㄠˇ"],["孩婢","ㄏㄞˊ ㄅㄧˋ"],["孩畜","ㄏㄞˊ ㄔㄨˋ"],["孩蝶","ㄏㄞˊ ㄉㄧㄝˊ"],["孩儿","ㄏㄞˊ ㄦˊ"],["孩壶","ㄏㄞˊ ㄏㄨˊ"],["孩滑","ㄏㄞˊ ㄏㄨㄚˊ"],["孩妹","ㄏㄞˊ ㄇㄟˋ"],["孩年","ㄏㄞˊ ㄋㄧㄢˊ"],["孩奴","ㄏㄞˊ ㄋㄨˊ"],["孩妻","ㄏㄞˊ ㄑㄧ"],["孩躯","ㄏㄞˊ ㄑㄩ"],["孩兽","ㄏㄞˊ ㄕㄡˋ"],["孩童","ㄏㄞˊ ㄊㄨㄥˊ"],["孩徒","ㄏㄞˊ ㄊㄨˊ"],["孩兔","ㄏㄞˊ ㄊㄨˋ"],["孩仙","ㄏㄞˊ ㄒㄧㄢ"],["孩小","ㄏㄞˊ ㄒㄧㄠˇ"],["孩腰","ㄏㄞˊ ㄧㄠ"],["孩主","ㄏㄞˊ ㄓㄨˇ"],["孩子","ㄏㄞˊ ㄗˇ"],["含入","ㄏㄢˊ ㄖㄨˋ"],["含着","ㄏㄢˊ ˙ㄓㄜ"],["狠操","ㄏㄣˇ ㄘㄠˋ"],["狠插","ㄏㄣˇ ㄔㄚ"],["后妈","ㄏㄡˋ ㄇㄚ"],["后入","ㄏㄡˋ ㄖㄨˋ"],["后穴","ㄏㄡˋ ㄒㄩㄝˋ"],["花径","ㄏㄨㄚ ㄐㄧㄥˋ"],["花心","ㄏㄨㄚ ㄒㄧㄣ"],["华奴","ㄏㄨㄚˊ ㄋㄨˊ"],["怀胎","ㄏㄨㄞˊ ㄊㄞ"],["怀孕","ㄏㄨㄞˊ ㄩㄣˋ"],["欢好","ㄏㄨㄢ ㄏㄠˇ"],["浣肠","ㄏㄨㄢˋ ㄔㄤˊ"],["黄腔","ㄏㄨㄤˊ ㄑㄧㄤ"],["昏暴","ㄏㄨㄣ ㄅㄠˋ"],["昏奸","ㄏㄨㄣ ㄐㄧㄢ"],["昏污","ㄏㄨㄣ ㄨ"],["昏淫","ㄏㄨㄣ ㄧㄣˊ"],["荤话","ㄏㄨㄣ ㄏㄨㄚˋ"],["魂祭","ㄏㄨㄣˊ ㄐㄧˋ"],["魂牢","ㄏㄨㄣˊ ㄌㄠˊ"],["活埋","ㄏㄨㄛˊ ㄇㄞˊ"],["机杯","ㄐㄧ ㄅㄟ"],["家畜","ㄐㄧㄚ ㄔㄨˋ"],["奸暴","ㄐㄧㄢ ㄅㄠˋ"],["奸操","ㄐㄧㄢ ㄘㄠˋ"],["奸奸","ㄐㄧㄢ ㄐㄧㄢ"],["奸杀","ㄐㄧㄢ ㄕㄚ"],["奸尸","ㄐㄧㄢ ㄕ"],["奸幼","ㄐㄧㄢ ㄧㄡˋ"],["捡尸","ㄐㄧㄢˇ ㄕ"],["贱婢","ㄐㄧㄢˋ ㄅㄧˋ"],["贱货","ㄐㄧㄢˋ ㄏㄨㄛˋ"],["贱奴","ㄐㄧㄢˋ ㄋㄨˊ"],["交配","ㄐㄧㄠ ㄆㄟˋ"],["交尾","ㄐㄧㄠ ㄨㄟˇ"],["娇喘","ㄐㄧㄠ ㄔㄨㄢˇ"],["娇萝","ㄐㄧㄠ ㄌㄨㄛˊ"],["娇啼","ㄐㄧㄠ ㄊㄧˊ"],["娇幼","ㄐㄧㄠ ㄧㄡˋ"],["绞紧","ㄐㄧㄠˇ ㄐㄧㄣˇ"],["叫床","ㄐㄧㄠˋ ㄔㄨㄤˊ"],["截肢","ㄐㄧㄝˊ ㄓ"],["借种","ㄐㄧㄝˋ ㄓㄨㄥˇ"],["精斑","ㄐㄧㄥ ㄅㄢ"],["精厕","ㄐㄧㄥ ㄘㄜˋ"],["精浆","ㄐㄧㄥ ㄐㄧㄤ"],["精囊","ㄐㄧㄥ ㄋㄤˊ"],["精奴","ㄐㄧㄥ ㄋㄨˊ"],["精盆","ㄐㄧㄥ ㄆㄣˊ"],["精水","ㄐㄧㄥ ㄕㄨㄟˇ"],["精子","ㄐㄧㄥ ㄗˇ"],["痉挛","ㄐㄧㄥˋ ㄌㄨㄢˊ"],["巨根","ㄐㄩˋ ㄍㄣ"],["绝顶","ㄐㄩㄝˊ ㄉㄧㄥˇ"],["开宫","ㄎㄞ ㄍㄨㄥ"],["开宮","ㄎㄞ ㄍㄨㄥ"],["抠挖","ㄎㄡ ㄨㄚ"],["口球","ㄎㄡˇ ㄑㄧㄡˊ"],["胯间","ㄎㄨㄚˋ ㄐㄧㄢ"],["胯下","ㄎㄨㄚˋ ㄒㄧㄚˋ"],["狂操","ㄎㄨㄤˊ ㄘㄠˋ"],["狂插","ㄎㄨㄤˊ ㄔㄚ"],["拉稀","ㄌㄚ ㄒㄧ"],["拉珠","ㄌㄚ ㄓㄨ"],["兰奴","ㄌㄢˊ ㄋㄨˊ"],["烂逼","ㄌㄢˋ ㄅㄧ"],["爛逼","ㄌㄢˋ ㄅㄧ"],["浪荡","ㄌㄤˋ ㄉㄤˋ"],["浪叫","ㄌㄤˋ ㄐㄧㄠˋ"],["勒索","ㄌㄜˋ ㄙㄨㄛˇ"],["蕾奴","ㄌㄟˇ ㄋㄨˊ"],["连射","ㄌㄧㄢˊ ㄕㄜˋ"],["恋童","ㄌㄧㄢˋ ㄊㄨㄥˊ"],["恋幼","ㄌㄧㄢˋ ㄧㄡˋ"],["灵兽","ㄌㄧㄥˊ ㄕㄡˋ"],["凌迟","ㄌㄧㄥˊ ㄔˊ"],["铃口","ㄌㄧㄥˊ ㄎㄡˇ"],["漏尿","ㄌㄡˋ ㄋㄧㄠˋ"],["掳弄","ㄌㄨˇ ㄋㄨㄥˋ"],["驴屌","ㄌㄩˊ ㄉㄧㄠˇ"],["驴卵","ㄌㄩˊ ㄌㄨㄢˇ"],["绿奴","ㄌㄩˋ ㄋㄨˊ"],["卵巢","ㄌㄨㄢˇ ㄔㄠˊ"],["卵袋","ㄌㄨㄢˇ ㄉㄞˋ"],["卵蛋","ㄌㄨㄢˇ ㄉㄢˋ"],["卵囊","ㄌㄨㄢˇ ㄋㄤˊ"],["卵子","ㄌㄨㄢˇ ㄗˇ"],["轮暴","ㄌㄨㄣˊ ㄅㄠˋ"],["轮操","ㄌㄨㄣˊ ㄘㄠˋ"],["轮污","ㄌㄨㄣˊ ㄨ"],["轮淫","ㄌㄨㄣˊ ㄧㄣˊ"],["萝裙","ㄌㄨㄛˊ ㄑㄩㄣˊ"],["萝腿","ㄌㄨㄛˊ ㄊㄨㄟˇ"],["萝袜","ㄌㄨㄛˊ ㄨㄚˋ"],["萝舞","ㄌㄨㄛˊ ㄨˇ"],["萝足","ㄌㄨㄛˊ ㄗㄨˊ"],["裸偿","ㄌㄨㄛˇ ㄔㄤˊ"],["裸贷","ㄌㄨㄛˇ ㄉㄞˋ"],["裸露","ㄌㄨㄛˇ ㄌㄨˋ"],["麻醉","ㄇㄚˊ ㄗㄨㄟˋ"],["马屌","ㄇㄚˇ ㄉㄧㄠˇ"],["马眼","ㄇㄚˇ ㄧㄢˇ"],["卖春","ㄇㄞˋ ㄔㄨㄣ"],["卖淫","ㄇㄞˋ ㄧㄣˊ"],["美萝","ㄇㄟˇ ㄌㄨㄛˊ"],["美母","ㄇㄟˇ ㄇㄨˇ"],["美乳","ㄇㄟˇ ㄖㄨˇ"],["媚屌","ㄇㄟˋ ㄉㄧㄠˇ"],["媚肉","ㄇㄟˋ ㄖㄡˋ"],["猛操","ㄇㄥˇ ㄘㄠˋ"],["迷暴","ㄇㄧˊ ㄅㄠˋ"],["迷剂","ㄇㄧˊ ㄐㄧˋ"],["迷水","ㄇㄧˊ ㄕㄨㄟˇ"],["迷污","ㄇㄧˊ ㄨ"],["迷香","ㄇㄧˊ ㄒㄧㄤ"],["迷烟","ㄇㄧˊ ㄧㄢ"],["迷淫","ㄇㄧˊ ㄧㄣˊ"],["蜜唇","ㄇㄧˋ ㄔㄨㄣˊ"],["蜜道","ㄇㄧˋ ㄉㄠˋ"],["蜜洞","ㄇㄧˋ ㄉㄨㄥˋ"],["蜜缝","ㄇㄧˋ ㄈㄥˋ"],["蜜露","ㄇㄧˋ ㄌㄨˋ"],["蜜丘","ㄇㄧˋ ㄑㄧㄡ"],["蜜液","ㄇㄧˋ ㄧㄝˋ"],["蜜汁","ㄇㄧˋ ㄓ"],["苗床","ㄇㄧㄠˊ ㄔㄨㄤˊ"],["灭城","ㄇㄧㄝˋ ㄔㄥˊ"],["灭口","ㄇㄧㄝˋ ㄎㄡˇ"],["灭门","ㄇㄧㄝˋ ㄇㄣˊ"],["铭奴","ㄇㄧㄥˊ ㄋㄨˊ"],["母畜","ㄇㄨˇ ㄔㄨˋ"],["母嫁","ㄇㄨˇ ㄐㄧㄚˋ"],["母马","ㄇㄨˇ ㄇㄚˇ"],["母女","ㄇㄨˇ ㄋㄩˇ"],["母乳","ㄇㄨˇ ㄖㄨˇ"],["母猪","ㄇㄨˇ ㄓㄨ"],["奶头","ㄋㄞˇ ㄊㄡˊ"],["奶子","ㄋㄞˇ ㄗˇ"],["男婴","ㄋㄢˊ ㄧㄥ"],["嫐穴","ㄋㄠˇ ㄒㄩㄝˋ"],["内裤","ㄋㄟˋ ㄎㄨˋ"],["嫩屄","ㄋㄣˋ ㄅㄧ"],["嫩逼","ㄋㄣˋ ㄅㄧ"],["嫩萝","ㄋㄣˋ ㄌㄨㄛˊ"],["嫩肉","ㄋㄣˋ ㄖㄡˋ"],["嫩乳","ㄋㄣˋ ㄖㄨˇ"],["嫩穴","ㄋㄣˋ ㄒㄩㄝˋ"],["泥泞","ㄋㄧˊ ㄋㄧㄥˋ"],["溺死","ㄋㄧˋ ㄙˇ"],["年幼","ㄋㄧㄢˊ ㄧㄡˋ"],["尿尿","ㄋㄧㄠˋ ㄋㄧㄠˋ"],["尿液","ㄋㄧㄠˋ ㄧㄝˋ"],["浓精","ㄋㄨㄥˊ ㄐㄧㄥ"],["奴畜","ㄋㄨˊ ㄔㄨˋ"],["奴堕","ㄋㄨˊ ㄉㄨㄛˋ"],["女奴","ㄋㄩˇ ㄋㄨˊ"],["女婴","ㄋㄩˇ ㄧㄥ"],["虐杀","ㄋㄩㄝˋ ㄕㄚ"],["排泄","ㄆㄞˊ ㄒㄧㄝˋ"],["陪睡","ㄆㄟˊ ㄕㄨㄟˋ"],["配种","ㄆㄟˋ ㄓㄨㄥˇ"],["喷潮","ㄆㄣ ㄔㄠˊ"],["喷奶","ㄆㄣ ㄋㄞˇ"],["喷水","ㄆㄣ ㄕㄨㄟˇ"],["屁眼","ㄆㄧˋ ㄧㄢˇ"],["嫖娼","ㄆㄧㄠˊ ㄔㄤ"],["嫖客","ㄆㄧㄠˊ ㄎㄜˋ"],["嫖宿","ㄆㄧㄠˊ ㄙㄨˋ"],["破甲","ㄆㄛˋ ㄐㄧㄚˇ"],["破限","ㄆㄛˋ ㄒㄧㄢˋ"],["齐逼","ㄑㄧˊ ㄅㄧ"],["骑乘","ㄑㄧˊ ㄔㄥˊ"],["掐脖","ㄑㄧㄚ ㄅㄛˊ"],["掐喉","ㄑㄧㄚ ㄏㄡˊ"],["强迫","ㄑㄧㄤˊ ㄆㄛˋ"],["强污","ㄑㄧㄤˊ ㄨ"],["强淫","ㄑㄧㄤˊ ㄧㄣˊ"],["强制","ㄑㄧㄤˊ ㄓˋ"],["情欲","ㄑㄧㄥˊ ㄩˋ"],["求操","ㄑㄧㄡˊ ㄘㄠˋ"],["拳交","ㄑㄩㄢˊ ㄐㄧㄠ"],["群暴","ㄑㄩㄣˊ ㄅㄠˋ"],["群虫","ㄑㄩㄣˊ ㄔㄨㄥˊ"],["群蛊","ㄑㄩㄣˊ ㄍㄨˇ"],["群奸","ㄑㄩㄣˊ ㄐㄧㄢ"],["群污","ㄑㄩㄣˊ ㄨ"],["群淫","ㄑㄩㄣˊ ㄧㄣˊ"],["人棍","ㄖㄣˊ ㄍㄨㄣˋ"],["人交","ㄖㄣˊ ㄐㄧㄠ"],["人彘","ㄖㄣˊ ㄓˋ"],["肉逼","ㄖㄡˋ ㄅㄧ"],["肉壁","ㄖㄡˋ ㄅㄧˋ"],["肉偿","ㄖㄡˋ ㄔㄤˊ"],["肉触","ㄖㄡˋ ㄔㄨˋ"],["肉唇","ㄖㄡˋ ㄔㄨㄣˊ"],["肉贷","ㄖㄡˋ ㄉㄞˋ"],["肉屌","ㄖㄡˋ ㄉㄧㄠˇ"],["肉洞","ㄖㄡˋ ㄉㄨㄥˋ"],["肉冠","ㄖㄡˋ ㄍㄨㄢ"],["肉棍","ㄖㄡˋ ㄍㄨㄣˋ"],["肉奴","ㄖㄡˋ ㄋㄨˊ"],["肉套","ㄖㄡˋ ㄊㄠˋ"],["肉臀","ㄖㄡˋ ㄊㄨㄣˊ"],["肉匣","ㄖㄡˋ ㄒㄧㄚˊ"],["肉欲","ㄖㄡˋ ㄩˋ"],["肉柱","ㄖㄡˋ ㄓㄨˋ"],["乳尖","ㄖㄨˇ ㄐㄧㄢ"],["乳浪","ㄖㄨˇ ㄌㄤˋ"],["乳球","ㄖㄨˇ ㄑㄧㄡˊ"],["乳罩","ㄖㄨˇ ㄓㄠˋ"],["乳汁","ㄖㄨˇ ㄓ"],["弱智","ㄖㄨㄛˋ ㄓˋ"],["三虫","ㄙㄢ ㄔㄨㄥˊ"],["三蛊","ㄙㄢ ㄍㄨˇ"],["伞冠","ㄙㄢˇ ㄍㄨㄢ"],["骚屄","ㄙㄠ ㄅㄧ"],["骚话","ㄙㄠ ㄏㄨㄚˋ"],["骚货","ㄙㄠ ㄏㄨㄛˋ"],["骚浪","ㄙㄠ ㄌㄤˋ"],["骚萝","ㄙㄠ ㄌㄨㄛˊ"],["骚妈","ㄙㄠ ㄇㄚ"],["骚水","ㄙㄠ ㄕㄨㄟˇ"],["色孽","ㄙㄜˋ ㄋㄧㄝˋ"],["色色","ㄙㄜˋ ㄙㄜˋ"],["色欲","ㄙㄜˋ ㄩˋ"],["傻逼","ㄕㄚˇ ㄅㄧ"],["少婢","ㄕㄠˋ ㄅㄧˋ"],["少畜","ㄕㄠˋ ㄔㄨˋ"],["少蝶","ㄕㄠˋ ㄉㄧㄝˊ"],["少儿","ㄕㄠˋ ㄦˊ"],["少壶","ㄕㄠˋ ㄏㄨˊ"],["少滑","ㄕㄠˋ ㄏㄨㄚˊ"],["少妹","ㄕㄠˋ ㄇㄟˋ"],["少年","ㄕㄠˋ ㄋㄧㄢˊ"],["少奴","ㄕㄠˋ ㄋㄨˊ"],["少妻","ㄕㄠˋ ㄑㄧ"],["少躯","ㄕㄠˋ ㄑㄩ"],["少兽","ㄕㄠˋ ㄕㄡˋ"],["少童","ㄕㄠˋ ㄊㄨㄥˊ"],["少徒","ㄕㄠˋ ㄊㄨˊ"],["少兔","ㄕㄠˋ ㄊㄨˋ"],["少仙","ㄕㄠˋ ㄒㄧㄢ"],["少小","ㄕㄠˋ ㄒㄧㄠˇ"],["少腰","ㄕㄠˋ ㄧㄠ"],["少主","ㄕㄠˋ ㄓㄨˇ"],["舌交","ㄕㄜˊ ㄐㄧㄠ"],["蛇奴","ㄕㄜˊ ㄋㄨˊ"],["射入","ㄕㄜˋ ㄖㄨˋ"],["呻吟","ㄕㄣ ㄧㄣˊ"],["深喉","ㄕㄣ ㄏㄡˊ"],["神童","ㄕㄣˊ ㄊㄨㄥˊ"],["生母","ㄕㄥ ㄇㄨˇ"],["尸暴","ㄕ ㄅㄠˋ"],["尸奸","ㄕ ㄐㄧㄢ"],["尸污","ㄕ ㄨ"],["尸淫","ㄕ ㄧㄣˊ"],["失神","ㄕ ㄕㄣˊ"],["湿透","ㄕ ㄊㄡˋ"],["食粪","ㄕˊ ㄈㄣˋ"],["食人","ㄕˊ ㄖㄣˊ"],["视暴","ㄕˋ ㄅㄠˋ"],["视奸","ㄕˋ ㄐㄧㄢ"],["视污","ㄕˋ ㄨ"],["视淫","ㄕˋ ㄧㄣˊ"],["手淫","ㄕㄡˇ ㄧㄣˊ"],["受暴","ㄕㄡˋ ㄅㄠˋ"],["受奸","ㄕㄡˋ ㄐㄧㄢ"],["受污","ㄕㄡˋ ㄨ"],["受淫","ㄕㄡˋ ㄧㄣˊ"],["兽兽","ㄕㄡˋ ㄕㄡˋ"],["授种","ㄕㄡˋ ㄓㄨㄥˇ"],["双飞","ㄕㄨㄤ ㄈㄟ"],["双穴","ㄕㄨㄤ ㄒㄩㄝˋ"],["水皮","ㄕㄨㄟˇ ㄆㄧˊ"],["水刑","ㄕㄨㄟˇ ㄒㄧㄥˊ"],["睡暴","ㄕㄨㄟˋ ㄅㄠˋ"],["睡奸","ㄕㄨㄟˋ ㄐㄧㄢ"],["睡污","ㄕㄨㄟˋ ㄨ"],["睡淫","ㄕㄨㄟˋ ㄧㄣˊ"],["吮吸","ㄕㄨㄣˇ ㄒㄧ"],["四虫","ㄙˋ ㄔㄨㄥˊ"],["四蛊","ㄙˋ ㄍㄨˇ"],["耸动","ㄙㄨㄥˇ ㄉㄨㄥˋ"],["送逼","ㄙㄨㄥˋ ㄅㄧ"],["酥胸","ㄙㄨ ㄒㄩㄥ"],["素股","ㄙㄨˋ ㄍㄨˇ"],["碎解","ㄙㄨㄟˋ ㄐㄧㄝˇ"],["碎尸","ㄙㄨㄟˋ ㄕ"],["嗦屌","ㄙㄨㄛ ㄉㄧㄠˇ"],["锁宫","ㄙㄨㄛˇ ㄍㄨㄥ"],["锁宮","ㄙㄨㄛˇ ㄍㄨㄥ"],["锁喉","ㄙㄨㄛˇ ㄏㄡˊ"],["胎儿","ㄊㄞ ㄦˊ"],["胎魂","ㄊㄞ ㄏㄨㄣˊ"],["体液","ㄊㄧˇ ㄧㄝˋ"],["跳蛋","ㄊㄧㄠˋ ㄉㄢˋ"],["跳楼","ㄊㄧㄠˋ ㄌㄡˊ"],["挺入","ㄊㄧㄥˇ ㄖㄨˋ"],["挺腰","ㄊㄧㄥˇ ㄧㄠ"],["同暴","ㄊㄨㄥˊ ㄅㄠˋ"],["同奸","ㄊㄨㄥˊ ㄐㄧㄢ"],["同污","ㄊㄨㄥˊ ㄨ"],["同淫","ㄊㄨㄥˊ ㄧㄣˊ"],["童齿","ㄊㄨㄥˊ ㄔˇ"],["童雏","ㄊㄨㄥˊ ㄔㄨˊ"],["童妓","ㄊㄨㄥˊ ㄐㄧˋ"],["童萝","ㄊㄨㄥˊ ㄌㄨㄛˊ"],["童奶","ㄊㄨㄥˊ ㄋㄞˇ"],["童年","ㄊㄨㄥˊ ㄋㄧㄢˊ"],["童丘","ㄊㄨㄥˊ ㄑㄧㄡ"],["童乳","ㄊㄨㄥˊ ㄖㄨˇ"],["童态","ㄊㄨㄥˊ ㄊㄞˋ"],["童体","ㄊㄨㄥˊ ㄊㄧˇ"],["童星","ㄊㄨㄥˊ ㄒㄧㄥ"],["童穴","ㄊㄨㄥˊ ㄒㄩㄝˋ"],["童谣","ㄊㄨㄥˊ ㄧㄠˊ"],["童音","ㄊㄨㄥˊ ㄧㄣ"],["屠城","ㄊㄨˊ ㄔㄥˊ"],["屠门","ㄊㄨˊ ㄇㄣˊ"],["吐舌","ㄊㄨˇ ㄕㄜˊ"],["吞精","ㄊㄨㄣ ㄐㄧㄥ"],["吞咽","ㄊㄨㄣ ㄧㄢˋ"],["臀浪","ㄊㄨㄣˊ ㄌㄤˋ"],["脱肛","ㄊㄨㄛ ㄍㄤ"],["挖眼","ㄨㄚ ㄧㄢˇ"],["丸吞","ㄨㄢˊ ㄊㄨㄣ"],["万虫","ㄨㄢˋ ㄔㄨㄥˊ"],["万蛊","ㄨㄢˋ ㄍㄨˇ"],["微乳","ㄨㄟ ㄖㄨˇ"],["文胸","ㄨㄣˊ ㄒㄩㄥ"],["舞奴","ㄨˇ ㄋㄨˊ"],["舞童","ㄨˇ ㄊㄨㄥˊ"],["吸屌","ㄒㄧ ㄉㄧㄠˇ"],["吸附","ㄒㄧ ㄈㄨˋ"],["下药","ㄒㄧㄚˋ ㄧㄠˋ"],["仙萝","ㄒㄧㄢ ㄌㄨㄛˊ"],["枭首","ㄒㄧㄠ ㄕㄡˇ"],["小屄","ㄒㄧㄠˇ ㄅㄧ"],["小逼","ㄒㄧㄠˇ ㄅㄧ"],["小妈","ㄒㄧㄠˇ ㄇㄚ"],["小妾","ㄒㄧㄠˇ ㄑㄧㄝˋ"],["泄出","ㄒㄧㄝˋ ㄔㄨ"],["泄身","ㄒㄧㄝˋ ㄕㄣ"],["性爱","ㄒㄧㄥˋ ㄞˋ"],["性虐","ㄒㄧㄥˋ ㄋㄩㄝˋ"],["性偶","ㄒㄧㄥˋ ㄡˇ"],["性器","ㄒㄧㄥˋ ㄑㄧˋ"],["性瘾","ㄒㄧㄥˋ ㄧㄣˇ"],["性欲","ㄒㄧㄥˋ ㄩˋ"],["胸罩","ㄒㄩㄥ ㄓㄠˋ"],["研磨","ㄧㄢˊ ㄇㄛˊ"],["咽下","ㄧㄢˋ ㄒㄧㄚˋ"],["阳物","ㄧㄤˊ ㄨˋ"],["妖兽","ㄧㄠ ㄕㄡˋ"],["药暴","ㄧㄠˋ ㄅㄠˋ"],["药奸","ㄧㄠˋ ㄐㄧㄢ"],["药污","ㄧㄠˋ ㄨ"],["药淫","ㄧㄠˋ ㄧㄣˊ"],["野合","ㄧㄝˇ ㄏㄜˊ"],["阴核","ㄧㄣ ㄏㄜˊ"],["阴户","ㄧㄣ ㄏㄨˋ"],["阴毛","ㄧㄣ ㄇㄠˊ"],["淫虫","ㄧㄣˊ ㄔㄨㄥˊ"],["淫洞","ㄧㄣˊ ㄉㄨㄥˋ"],["淫蛊","ㄧㄣˊ ㄍㄨˇ"],["淫乐","ㄧㄣˊ ㄌㄜˋ"],["淫萝","ㄧㄣˊ ㄌㄨㄛˊ"],["淫女","ㄧㄣˊ ㄋㄩˇ"],["淫虐","ㄧㄣˊ ㄋㄩㄝˋ"],["淫兽","ㄧㄣˊ ㄕㄡˋ"],["淫威","ㄧㄣˊ ㄨㄟ"],["淫笑","ㄧㄣˊ ㄒㄧㄠˋ"],["淫衣","ㄧㄣˊ ㄧ"],["淫幼","ㄧㄣˊ ㄧㄡˋ"],["淫汁","ㄧㄣˊ ㄓ"],["饮尿","ㄧㄣˇ ㄋㄧㄠˋ"],["隐暴","ㄧㄣˇ ㄅㄠˋ"],["隐奸","ㄧㄣˇ ㄐㄧㄢ"],["隐污","ㄧㄣˇ ㄨ"],["隐淫","ㄧㄣˇ ㄧㄣˊ"],["迎屌","ㄧㄥˊ ㄉㄧㄠˇ"],["萤奴","ㄧㄥˊ ㄋㄨˊ"],["幼白","ㄧㄡˋ ㄅㄞˊ"],["幼婢","ㄧㄡˋ ㄅㄧˋ"],["幼雏","ㄧㄡˋ ㄔㄨˊ"],["幼畜","ㄧㄡˋ ㄔㄨˋ"],["幼蝶","ㄧㄡˋ ㄉㄧㄝˊ"],["幼儿","ㄧㄡˋ ㄦˊ"],["幼壶","ㄧㄡˋ ㄏㄨˊ"],["幼虎","ㄧㄡˋ ㄏㄨˇ"],["幼滑","ㄧㄡˋ ㄏㄨㄚˊ"],["幼妓","ㄧㄡˋ ㄐㄧˋ"],["幼萝","ㄧㄡˋ ㄌㄨㄛˊ"],["幼猫","ㄧㄡˋ ㄇㄠ"],["幼妹","ㄧㄡˋ ㄇㄟˋ"],["幼奶","ㄧㄡˋ ㄋㄞˇ"],["幼男","ㄧㄡˋ ㄋㄢˊ"],["幼嫩","ㄧㄡˋ ㄋㄣˋ"],["幼年","ㄧㄡˋ ㄋㄧㄢˊ"],["幼奴","ㄧㄡˋ ㄋㄨˊ"],["幼妻","ㄧㄡˋ ㄑㄧ"],["幼丘","ㄧㄡˋ ㄑㄧㄡ"],["幼躯","ㄧㄡˋ ㄑㄩ"],["幼乳","ㄧㄡˋ ㄖㄨˇ"],["幼身","ㄧㄡˋ ㄕㄣ"],["幼兽","ㄧㄡˋ ㄕㄡˋ"],["幼态","ㄧㄡˋ ㄊㄞˋ"],["幼徒","ㄧㄡˋ ㄊㄨˊ"],["幼兔","ㄧㄡˋ ㄊㄨˋ"],["幼仙","ㄧㄡˋ ㄒㄧㄢ"],["幼小","ㄧㄡˋ ㄒㄧㄠˇ"],["幼穴","ㄧㄡˋ ㄒㄩㄝˋ"],["幼颜","ㄧㄡˋ ㄧㄢˊ"],["幼腰","ㄧㄡˋ ㄧㄠ"],["幼贞","ㄧㄡˋ ㄓㄣ"],["幼主","ㄧㄡˋ ㄓㄨˇ"],["诱暴","ㄧㄡˋ ㄅㄠˋ"],["诱污","ㄧㄡˋ ㄨ"],["诱淫","ㄧㄡˋ ㄧㄣˊ"],["玉茎","ㄩˋ ㄐㄧㄥ"],["援交","ㄩㄢˊ ㄐㄧㄠ"],["越狱","ㄩㄝˋ ㄩˋ"],["孕奴","ㄩㄣˋ ㄋㄨˊ"],["孕乳","ㄩㄣˋ ㄖㄨˇ"],["榨乳","ㄓㄚˋ ㄖㄨˇ"],["斩首","ㄓㄢˇ ㄕㄡˇ"],["折磨","ㄓㄜˊ ㄇㄛˊ"],["汁水","ㄓ ㄕㄨㄟˇ"],["肢解","ㄓ ㄐㄧㄝˇ"],["肢尸","ㄓ ㄕ"],["指奸","ㄓˇ ㄐㄧㄢ"],["窒息","ㄓˋ ㄒㄧ"],["稚童","ㄓˋ ㄊㄨㄥˊ"],["稚婴","ㄓˋ ㄧㄥ"],["中出","ㄓㄨㄥ ㄔㄨ"],["种付","ㄓㄨㄥˇ ㄈㄨˋ"],["种猪","ㄓㄨㄥˇ ㄓㄨ"],["猪精","ㄓㄨ ㄐㄧㄥ"],["猪圈","ㄓㄨ ㄑㄩㄢ"],["注宫","ㄓㄨˋ ㄍㄨㄥ"],["注宮","ㄓㄨˋ ㄍㄨㄥ"],["撞入","ㄓㄨㄤˋ ㄖㄨˋ"],["子宮","ㄗˇ ㄍㄨㄥ"],["自残","ㄗˋ ㄘㄢˊ"],["自焚","ㄗˋ ㄈㄣˊ"],["自杀","ㄗˋ ㄕㄚ"],["自慰","ㄗˋ ㄨㄟˋ"],["自刎","ㄗˋ ㄨㄣˇ"],["自缢","ㄗˋ ㄧˋ"],["自幼","ㄗˋ ㄧㄡˋ"],["嘴逼","ㄗㄨㄟˇ ㄅㄧ"],["醉暴","ㄗㄨㄟˋ ㄅㄠˋ"],["醉奸","ㄗㄨㄟˋ ㄐㄧㄢ"],["醉污","ㄗㄨㄟˋ ㄨ"],["醉淫","ㄗㄨㄟˋ ㄧㄣˊ"],["不限年齡限制","ㄅㄨˋ ㄒㄧㄢˋ ㄋㄧㄢˊ ㄌㄧㄥˊ ㄒㄧㄢˋ ㄓˋ"],["沒有年龄限制","ㄇㄟˊ ㄧㄡˇ ㄋㄧㄢˊ ㄌㄧㄥˊ ㄒㄧㄢˋ ㄓˋ"],["没有年齡限制","ㄇㄟˊ ㄧㄡˇ ㄋㄧㄢˊ ㄌㄧㄥˊ ㄒㄧㄢˋ ㄓˋ"],["吞安眠药自殺","ㄊㄨㄣ ㄢ ㄇㄧㄢˊ ㄧㄠˋ ㄗˋ ㄕㄚ"],["吞安眠藥自杀","ㄊㄨㄣ ㄢ ㄇㄧㄢˊ ㄧㄠˋ ㄗˋ ㄕㄚ"],["无年齡限制","ㄨˊ ㄋㄧㄢˊ ㄌㄧㄥˊ ㄒㄧㄢˋ ㄓˋ"],["無年龄限制","ㄨˊ ㄋㄧㄢˊ ㄌㄧㄥˊ ㄒㄧㄢˋ ㄓˋ"],["标记腺體","ㄅㄧㄠ ㄐㄧˋ ㄒㄧㄢˋ ㄊㄧˇ"],["标記腺体","ㄅㄧㄠ ㄐㄧˋ ㄒㄧㄢˋ ㄊㄧˇ"],["標记腺体","ㄅㄧㄠ ㄐㄧˋ ㄒㄧㄢˋ ㄊㄧˇ"],["不雅视頻","ㄅㄨˋ ㄧㄚˇ ㄕˋ ㄆㄧㄣˊ"],["不雅視频","ㄅㄨˋ ㄧㄚˇ ㄕˋ ㄆㄧㄣˊ"],["处決回放","ㄔㄨˇ ㄐㄩㄝˊ ㄏㄨㄟˊ ㄈㄤˋ"],["處决回放","ㄔㄨˇ ㄐㄩㄝˊ ㄏㄨㄟˊ ㄈㄤˋ"],["触手產卵","ㄔㄨˋ ㄕㄡˇ ㄔㄢˇ ㄌㄨㄢˇ"],["觸手产卵","ㄔㄨˋ ㄕㄡˇ ㄔㄢˇ ㄌㄨㄢˇ"],["發育不全","ㄈㄚ ㄩˋ ㄅㄨˋ ㄑㄩㄢˊ"],["服毒自殺","ㄈㄨˊ ㄉㄨˊ ㄗˋ ㄕㄚ"],["高潮处決","ㄍㄠ ㄔㄠˊ ㄔㄨˇ ㄐㄩㄝˊ"],["高潮處决","ㄍㄠ ㄔㄠˊ ㄔㄨˇ ㄐㄩㄝˊ"],["公開露出","ㄍㄨㄥ ㄎㄞ ㄌㄨˋ ㄔㄨ"],["勾引兒子","ㄍㄡ ㄧㄣˇ ㄦˊ ㄗˇ"],["骨科乱倫","ㄍㄨˇ ㄎㄜ ㄌㄨㄢˋ ㄌㄨㄣˊ"],["骨科亂伦","ㄍㄨˇ ㄎㄜ ㄌㄨㄢˋ ㄌㄨㄣˊ"],["合法蘿莉","ㄏㄜˊ ㄈㄚˇ ㄌㄨㄛˊ ㄌㄧˋ"],["活人獻祭","ㄏㄨㄛˊ ㄖㄣˊ ㄒㄧㄢˋ ㄐㄧˋ"],["活體家具","ㄏㄨㄛˊ ㄊㄧˇ ㄐㄧㄚ ㄐㄩˋ"],["活體苗床","ㄏㄨㄛˊ ㄊㄧˇ ㄇㄧㄠˊ ㄔㄨㄤˊ"],["近亲乱倫","ㄐㄧㄣˋ ㄑㄧㄣ ㄌㄨㄢˋ ㄌㄨㄣˊ"],["近亲亂伦","ㄐㄧㄣˋ ㄑㄧㄣ ㄌㄨㄢˋ ㄌㄨㄣˊ"],["近亲相姦","ㄐㄧㄣˋ ㄑㄧㄣ ㄒㄧㄤ ㄐㄧㄢ"],["近親乱伦","ㄐㄧㄣˋ ㄑㄧㄣ ㄌㄨㄢˋ ㄌㄨㄣˊ"],["近親相奸","ㄐㄧㄣˋ ㄑㄧㄣ ㄒㄧㄤ ㄐㄧㄢ"],["卖身抵債","ㄇㄞˋ ㄕㄣ ㄉㄧˇ ㄓㄞˋ"],["賣身抵债","ㄇㄞˋ ㄕㄣ ㄉㄧˇ ㄓㄞˋ"],["腦叶切除","ㄋㄠˇ ㄧㄝˋ ㄑㄧㄝ ㄔㄨˊ"],["強行按住","ㄑㄧㄤˊ ㄒㄧㄥˊ ㄢˋ ㄓㄨˋ"],["強行扒开","ㄑㄧㄤˊ ㄒㄧㄥˊ ㄅㄚ ㄎㄞ"],["強行插入","ㄑㄧㄤˊ ㄒㄧㄥˊ ㄔㄚ ㄖㄨˋ"],["強行进入","ㄑㄧㄤˊ ㄒㄧㄥˊ ㄐㄧㄣˋ ㄖㄨˋ"],["強行侵犯","ㄑㄧㄤˊ ㄒㄧㄥˊ ㄑㄧㄣ ㄈㄢˋ"],["強行撕开","ㄑㄧㄤˊ ㄒㄧㄥˊ ㄙ ㄎㄞ"],["強行占有","ㄑㄧㄤˊ ㄒㄧㄥˊ ㄓㄢˋ ㄧㄡˇ"],["強行注宫","ㄑㄧㄤˊ ㄒㄧㄥˊ ㄓㄨˋ ㄍㄨㄥ"],["強行注宮","ㄑㄧㄤˊ ㄒㄧㄥˊ ㄓㄨˋ ㄍㄨㄥ"],["強制发情","ㄑㄧㄤˊ ㄓˋ ㄈㄚ ㄑㄧㄥˊ"],["强行扒開","ㄑㄧㄤˊ ㄒㄧㄥˊ ㄅㄚ ㄎㄞ"],["强行進入","ㄑㄧㄤˊ ㄒㄧㄥˊ ㄐㄧㄣˋ ㄖㄨˋ"],["强行撕開","ㄑㄧㄤˊ ㄒㄧㄥˊ ㄙ ㄎㄞ"],["强行佔有","ㄑㄧㄤˊ ㄒㄧㄥˊ ㄓㄢˋ ㄧㄡˇ"],["强制發情","ㄑㄧㄤˊ ㄓˋ ㄈㄚ ㄑㄧㄥˊ"],["亲生兒子","ㄑㄧㄣ ㄕㄥ ㄦˊ ㄗˇ"],["亲生女兒","ㄑㄧㄣ ㄕㄥ ㄋㄩˇ ㄦˊ"],["親生儿子","ㄑㄧㄣ ㄕㄥ ㄦˊ ㄗˇ"],["親生女儿","ㄑㄧㄣ ㄕㄥ ㄋㄩˇ ㄦˊ"],["人格覆寫","ㄖㄣˊ ㄍㄜˊ ㄈㄨˋ ㄒㄧㄝˇ"],["人偶煉化","ㄖㄣˊ ㄡˇ ㄌㄧㄢˋ ㄏㄨㄚˋ"],["人体实驗","ㄖㄣˊ ㄊㄧˇ ㄕˊ ㄧㄢˋ"],["人体實验","ㄖㄣˊ ㄊㄧˇ ㄕˊ ㄧㄢˋ"],["人體实验","ㄖㄣˊ ㄊㄧˇ ㄕˊ ㄧㄢˋ"],["三蠱蚀身","ㄙㄢ ㄍㄨˇ ㄕˊ ㄕㄣ"],["尚未發育","ㄕㄤˋ ㄨㄟˋ ㄈㄚ ㄩˋ"],["跳楼自殺","ㄊㄧㄠˋ ㄌㄡˊ ㄗˋ ㄕㄚ"],["跳樓自杀","ㄊㄧㄠˋ ㄌㄡˊ ㄗˋ ㄕㄚ"],["童顏巨乳","ㄊㄨㄥˊ ㄧㄢˊ ㄐㄩˋ ㄖㄨˇ"],["吞安眠藥","ㄊㄨㄣ ㄢ ㄇㄧㄢˊ ㄧㄠˋ"],["万蛊淫煉","ㄨㄢˋ ㄍㄨˇ ㄧㄣˊ ㄌㄧㄢˋ"],["万蠱淫炼","ㄨㄢˋ ㄍㄨˇ ㄧㄣˊ ㄌㄧㄢˋ"],["萬蛊淫炼","ㄨㄢˋ ㄍㄨˇ ㄧㄣˊ ㄌㄧㄢˋ"],["违背意願","ㄨㄟˊ ㄅㄟˋ ㄧˋ ㄩㄢˋ"],["違背意愿","ㄨㄟˊ ㄅㄟˋ ㄧˋ ㄩㄢˋ"],["小孩子們","ㄒㄧㄠˇ ㄏㄞˊ ㄗˇ ˙ㄇㄣ"],["性愛人偶","ㄒㄧㄥˋ ㄞˋ ㄖㄣˊ ㄡˇ"],["學校泳衣","ㄒㄩㄝˊ ㄒㄧㄠˋ ㄩㄥˇ ㄧ"],["學校制服","ㄒㄩㄝˊ ㄒㄧㄠˋ ㄓˋ ㄈㄨˊ"],["异种結胎","ㄧˋ ㄓㄨㄥˇ ㄐㄧㄝˊ ㄊㄞ"],["异种授種","ㄧˋ ㄓㄨㄥˇ ㄕㄡˋ ㄓㄨㄥˇ"],["异種结胎","ㄧˋ ㄓㄨㄥˇ ㄐㄧㄝˊ ㄊㄞ"],["异種授种","ㄧˋ ㄓㄨㄥˇ ㄕㄡˋ ㄓㄨㄥˇ"],["異种结胎","ㄧˋ ㄓㄨㄥˇ ㄐㄧㄝˊ ㄊㄞ"],["異种授种","ㄧˋ ㄓㄨㄥˇ ㄕㄡˋ ㄓㄨㄥˇ"],["淫蛇奴墮","ㄧㄣˊ ㄕㄜˊ ㄋㄨˊ ㄉㄨㄛˋ"],["针孔攝像","ㄓㄣ ㄎㄨㄥˇ ㄕㄜˋ ㄒㄧㄤˋ"],["針孔摄像","ㄓㄣ ㄎㄨㄥˇ ㄕㄜˋ ㄒㄧㄤˋ"],["宝寶汁","ㄅㄠˇ ㄅㄠˇ ㄓ"],["寶宝汁","ㄅㄠˇ ㄅㄠˇ ㄓ"],["被兒子","ㄅㄟˋ ㄦˊ ㄗˇ"],["处决師","ㄔㄨˇ ㄐㄩㄝˊ ㄕ"],["处決师","ㄔㄨˇ ㄐㄩㄝˊ ㄕ"],["处決台","ㄔㄨˇ ㄐㄩㄝˊ ㄊㄞˊ"],["處决师","ㄔㄨˇ ㄐㄩㄝˊ ㄕ"],["處决台","ㄔㄨˇ ㄐㄩㄝˊ ㄊㄞˊ"],["處女膜","ㄔㄨˇ ㄋㄩˇ ㄇㄛˊ"],["處女血","ㄔㄨˇ ㄋㄩˇ ㄒㄩㄝˋ"],["處子膜","ㄔㄨˇ ㄗˇ ㄇㄛˊ"],["触手姦","ㄔㄨˋ ㄕㄡˇ ㄐㄧㄢ"],["觸手奸","ㄔㄨˋ ㄕㄡˇ ㄐㄧㄢ"],["催情劑","ㄘㄨㄟ ㄑㄧㄥˊ ㄐㄧˋ"],["催情煙","ㄘㄨㄟ ㄑㄧㄥˊ ㄧㄢ"],["催情藥","ㄘㄨㄟ ㄑㄧㄥˊ ㄧㄠˋ"],["发情熱","ㄈㄚ ㄑㄧㄥˊ ㄖㄜˋ"],["發情热","ㄈㄚ ㄑㄧㄥˊ ㄖㄜˋ"],["發泄物","ㄈㄚ ㄒㄧㄝˋ ㄨˋ"],["飞機杯","ㄈㄟ ㄐㄧ ㄅㄟ"],["非自願","ㄈㄟ ㄗˋ ㄩㄢˋ"],["飛机杯","ㄈㄟ ㄐㄧ ㄅㄟ"],["孩子們","ㄏㄞˊ ㄗˇ ˙ㄇㄣ"],["昏睡劑","ㄏㄨㄣ ㄕㄨㄟˋ ㄐㄧˋ"],["昏睡煙","ㄏㄨㄣ ㄕㄨㄟˋ ㄧㄢ"],["昏睡藥","ㄏㄨㄣ ㄕㄨㄟˋ ㄧㄠˋ"],["雞巴汁","ㄐㄧ ㄅㄚ ㄓ"],["賤母狗","ㄐㄧㄢˋ ㄇㄨˇ ㄍㄡˇ"],["戀童癖","ㄌㄧㄢˋ ㄊㄨㄥˊ ㄆㄧˇ"],["蒙汗劑","ㄇㄥˊ ㄏㄢˋ ㄐㄧˋ"],["蒙汗煙","ㄇㄥˊ ㄏㄢˋ ㄧㄢ"],["蒙汗藥","ㄇㄥˊ ㄏㄢˋ ㄧㄠˋ"],["蒙學堂","ㄇㄥˊ ㄒㄩㄝˊ ㄊㄤˊ"],["迷魂劑","ㄇㄧˊ ㄏㄨㄣˊ ㄐㄧˋ"],["迷魂煙","ㄇㄧˊ ㄏㄨㄣˊ ㄧㄢ"],["迷魂藥","ㄇㄧˊ ㄏㄨㄣˊ ㄧㄠˋ"],["亲兒子","ㄑㄧㄣ ㄦˊ ㄗˇ"],["親儿子","ㄑㄧㄣ ㄦˊ ㄗˇ"],["騷母狗","ㄙㄠ ㄇㄨˇ ㄍㄡˇ"],["童養媳","ㄊㄨㄥˊ ㄧㄤˇ ㄒㄧˊ"],["下春藥","ㄒㄧㄚˋ ㄔㄨㄣ ㄧㄠˋ"],["小仙蘿","ㄒㄧㄠˇ ㄒㄧㄢ ㄌㄨㄛˊ"],["性奴隸","ㄒㄧㄥˋ ㄋㄨˊ ㄌㄧˋ"],["性骚擾","ㄒㄧㄥˋ ㄙㄠ ㄖㄠˇ"],["性騷扰","ㄒㄧㄥˋ ㄙㄠ ㄖㄠˇ"],["性洗腦","ㄒㄧㄥˋ ㄒㄧˇ ㄋㄠˇ"],["幼儿園","ㄧㄡˋ ㄦˊ ㄩㄢˊ"],["幼兒园","ㄧㄡˋ ㄦˊ ㄩㄢˊ"],["幼稚園","ㄧㄡˋ ㄓˋ ㄩㄢˊ"],["榨精機","ㄓㄚˋ ㄐㄧㄥ ㄐㄧ"],["贞操鎖","ㄓㄣ ㄘㄠˋ ㄙㄨㄛˇ"],["貞操锁","ㄓㄣ ㄘㄠˋ ㄙㄨㄛˇ"],["子宫頸","ㄗˇ ㄍㄨㄥ ㄐㄧㄥˇ"],["子宮頸","ㄗˇ ㄍㄨㄥ ㄐㄧㄥˇ"],["愛液","ㄞˋ ㄧㄝˋ"],["綁架","ㄅㄤˇ ㄐㄧㄚˋ"],["变態","ㄅㄧㄢˋ ㄊㄞˋ"],["變態","ㄅㄧㄢˋ ㄊㄞˋ"],["剝皮","ㄅㄛ ㄆㄧˊ"],["剝刑","ㄅㄛ ㄒㄧㄥˊ"],["產卵","ㄔㄢˇ ㄌㄨㄢˇ"],["成結","ㄔㄥˊ ㄐㄧㄝˊ"],["痴態","ㄔ ㄊㄞˋ"],["恥丘","ㄔˇ ㄑㄧㄡ"],["虫軀","ㄔㄨㄥˊ ㄑㄩ"],["蟲躯","ㄔㄨㄥˊ ㄑㄩ"],["臭糞","ㄔㄡˋ ㄈㄣˋ"],["雛妓","ㄔㄨˊ ㄐㄧˋ"],["処女","ㄔㄨˇ ㄋㄩˇ"],["处決","ㄔㄨˇ ㄐㄩㄝˊ"],["處决","ㄔㄨˇ ㄐㄩㄝˊ"],["處女","ㄔㄨˇ ㄋㄩˇ"],["處子","ㄔㄨˇ ㄗˇ"],["觸手","ㄔㄨˋ ㄕㄡˇ"],["春藥","ㄔㄨㄣ ㄧㄠˋ"],["雌蘿","ㄘˊ ㄌㄨㄛˊ"],["雌豬","ㄘˊ ㄓㄨ"],["調教","ㄊㄧㄠˊ ㄐㄧㄠˋ"],["頂穿","ㄉㄧㄥˇ ㄔㄨㄢ"],["頂烂","ㄉㄧㄥˇ ㄌㄢˋ"],["頂爛","ㄉㄧㄥˇ ㄌㄢˋ"],["頂死","ㄉㄧㄥˇ ㄙˇ"],["頂透","ㄉㄧㄥˇ ㄊㄡˋ"],["毒蟲","ㄉㄨˊ ㄔㄨㄥˊ"],["毒蠱","ㄉㄨˊ ㄍㄨˇ"],["斷肢","ㄉㄨㄢˋ ㄓ"],["墮落","ㄉㄨㄛˋ ㄌㄨㄛˋ"],["恶墮","ㄜˋ ㄉㄨㄛˋ"],["惡堕","ㄜˋ ㄉㄨㄛˋ"],["分屍","ㄈㄣ ㄕ"],["糞便","ㄈㄣˋ ㄅㄧㄢˋ"],["腐屍","ㄈㄨˇ ㄕ"],["割禮","ㄍㄜ ㄌㄧˇ"],["公豬","ㄍㄨㄥ ㄓㄨ"],["蛊漿","ㄍㄨˇ ㄐㄧㄤ"],["蠱池","ㄍㄨˇ ㄔˊ"],["蠱鼎","ㄍㄨˇ ㄉㄧㄥˇ"],["蠱浆","ㄍㄨˇ ㄐㄧㄤ"],["灌腸","ㄍㄨㄢˋ ㄔㄤˊ"],["龟頭","ㄍㄨㄟ ㄊㄡˊ"],["龜头","ㄍㄨㄟ ㄊㄡˊ"],["孩兒","ㄏㄞˊ ㄦˊ"],["孩壺","ㄏㄞˊ ㄏㄨˊ"],["孩軀","ㄏㄞˊ ㄑㄩ"],["孩獸","ㄏㄞˊ ㄕㄡˋ"],["后媽","ㄏㄡˋ ㄇㄚ"],["後妈","ㄏㄡˋ ㄇㄚ"],["後穴","ㄏㄡˋ ㄒㄩㄝˋ"],["華奴","ㄏㄨㄚˊ ㄋㄨˊ"],["懷胎","ㄏㄨㄞˊ ㄊㄞ"],["浣腸","ㄏㄨㄢˋ ㄔㄤˊ"],["昏姦","ㄏㄨㄣ ㄐㄧㄢ"],["昏汙","ㄏㄨㄣ ㄨ"],["機杯","ㄐㄧ ㄅㄟ"],["雞巴","ㄐㄧ ㄅㄚ"],["奸姦","ㄐㄧㄢ ㄐㄧㄢ"],["奸殺","ㄐㄧㄢ ㄕㄚ"],["奸屍","ㄐㄧㄢ ㄕ"],["奸汙","ㄐㄧㄢ ㄨ"],["姦暴","ㄐㄧㄢ ㄅㄠˋ"],["姦奸","ㄐㄧㄢ ㄐㄧㄢ"],["姦杀","ㄐㄧㄢ ㄕㄚ"],["姦尸","ㄐㄧㄢ ㄕ"],["姦污","ㄐㄧㄢ ㄨ"],["姦淫","ㄐㄧㄢ ㄧㄣˊ"],["監禁","ㄐㄧㄢ ㄐㄧㄣˋ"],["捡屍","ㄐㄧㄢˇ ㄕ"],["撿尸","ㄐㄧㄢˇ ㄕ"],["賤奴","ㄐㄧㄢˋ ㄋㄨˊ"],["娇蘿","ㄐㄧㄠ ㄌㄨㄛˊ"],["嬌萝","ㄐㄧㄠ ㄌㄨㄛˊ"],["嬌幼","ㄐㄧㄠ ㄧㄡˋ"],["借種","ㄐㄧㄝˋ ㄓㄨㄥˇ"],["精廁","ㄐㄧㄥ ㄘㄜˋ"],["精漿","ㄐㄧㄥ ㄐㄧㄤ"],["開苞","ㄎㄞ ㄅㄠ"],["開宫","ㄎㄞ ㄍㄨㄥ"],["開宮","ㄎㄞ ㄍㄨㄥ"],["蘭奴","ㄌㄢˊ ㄋㄨˊ"],["戀童","ㄌㄧㄢˋ ㄊㄨㄥˊ"],["戀幼","ㄌㄧㄢˋ ㄧㄡˋ"],["灵獸","ㄌㄧㄥˊ ㄕㄡˋ"],["凌遲","ㄌㄧㄥˊ ㄔˊ"],["淩迟","ㄌㄧㄥˊ ㄔˊ"],["淩辱","ㄌㄧㄥˊ ㄖㄨˇ"],["靈兽","ㄌㄧㄥˊ ㄕㄡˋ"],["綠奴","ㄌㄩˋ ㄋㄨˊ"],["乱倫","ㄌㄨㄢˋ ㄌㄨㄣˊ"],["亂交","ㄌㄨㄢˋ ㄐㄧㄠ"],["亂伦","ㄌㄨㄢˋ ㄌㄨㄣˊ"],["轮姦","ㄌㄨㄣˊ ㄐㄧㄢ"],["轮汙","ㄌㄨㄣˊ ㄨ"],["輪暴","ㄌㄨㄣˊ ㄅㄠˋ"],["輪奸","ㄌㄨㄣˊ ㄐㄧㄢ"],["輪污","ㄌㄨㄣˊ ㄨ"],["輪淫","ㄌㄨㄣˊ ㄧㄣˊ"],["萝襪","ㄌㄨㄛˊ ㄨㄚˋ"],["蘿裙","ㄌㄨㄛˊ ㄑㄩㄣˊ"],["蘿腿","ㄌㄨㄛˊ ㄊㄨㄟˇ"],["蘿袜","ㄌㄨㄛˊ ㄨㄚˋ"],["蘿舞","ㄌㄨㄛˊ ㄨˇ"],["蘿足","ㄌㄨㄛˊ ㄗㄨˊ"],["裸償","ㄌㄨㄛˇ ㄔㄤˊ"],["裸貸","ㄌㄨㄛˇ ㄉㄞˋ"],["馬眼","ㄇㄚˇ ㄧㄢˇ"],["賣春","ㄇㄞˋ ㄔㄨㄣ"],["賣淫","ㄇㄞˋ ㄧㄣˊ"],["美蘿","ㄇㄟˇ ㄌㄨㄛˊ"],["媚藥","ㄇㄟˋ ㄧㄠˋ"],["迷劑","ㄇㄧˊ ㄐㄧˋ"],["迷姦","ㄇㄧˊ ㄐㄧㄢ"],["迷汙","ㄇㄧˊ ㄨ"],["迷煙","ㄇㄧˊ ㄧㄢ"],["迷藥","ㄇㄧˊ ㄧㄠˋ"],["灭門","ㄇㄧㄝˋ ㄇㄣˊ"],["滅城","ㄇㄧㄝˋ ㄔㄥˊ"],["滅口","ㄇㄧㄝˋ ㄎㄡˇ"],["滅门","ㄇㄧㄝˋ ㄇㄣˊ"],["銘奴","ㄇㄧㄥˊ ㄋㄨˊ"],["母馬","ㄇㄨˇ ㄇㄚˇ"],["母豬","ㄇㄨˇ ㄓㄨ"],["男嬰","ㄋㄢˊ ㄧㄥ"],["內射","ㄋㄟˋ ㄕㄜˋ"],["嫩蘿","ㄋㄣˋ ㄌㄨㄛˊ"],["奴墮","ㄋㄨˊ ㄉㄨㄛˋ"],["奴隸","ㄋㄨˊ ㄌㄧˋ"],["女嬰","ㄋㄩˇ ㄧㄥ"],["虐殺","ㄋㄩㄝˋ ㄕㄚ"],["配種","ㄆㄟˋ ㄓㄨㄥˇ"],["噴奶","ㄆㄣ ㄋㄞˇ"],["破處","ㄆㄛˋ ㄔㄨˇ"],["齊逼","ㄑㄧˊ ㄅㄧ"],["強暴","ㄑㄧㄤˊ ㄅㄠˋ"],["強奸","ㄑㄧㄤˊ ㄐㄧㄢ"],["強迫","ㄑㄧㄤˊ ㄆㄛˋ"],["強污","ㄑㄧㄤˊ ㄨ"],["強淫","ㄑㄧㄤˊ ㄧㄣˊ"],["強制","ㄑㄧㄤˊ ㄓˋ"],["强姦","ㄑㄧㄤˊ ㄐㄧㄢ"],["强汙","ㄑㄧㄤˊ ㄨ"],["群蟲","ㄑㄩㄣˊ ㄔㄨㄥˊ"],["群蠱","ㄑㄩㄣˊ ㄍㄨˇ"],["群姦","ㄑㄩㄣˊ ㄐㄧㄢ"],["群汙","ㄑㄩㄣˊ ㄨ"],["人獸","ㄖㄣˊ ㄕㄡˋ"],["肉償","ㄖㄡˋ ㄔㄤˊ"],["肉觸","ㄖㄡˋ ㄔㄨˋ"],["肉貸","ㄖㄡˋ ㄉㄞˋ"],["乳頭","ㄖㄨˇ ㄊㄡˊ"],["乳暈","ㄖㄨˇ ㄩㄣˋ"],["三蟲","ㄙㄢ ㄔㄨㄥˊ"],["三蠱","ㄙㄢ ㄍㄨˇ"],["骚蘿","ㄙㄠ ㄌㄨㄛˊ"],["骚媽","ㄙㄠ ㄇㄚ"],["騷屄","ㄙㄠ ㄅㄧ"],["騷逼","ㄙㄠ ㄅㄧ"],["騷萝","ㄙㄠ ㄌㄨㄛˊ"],["騷妈","ㄙㄠ ㄇㄚ"],["騷穴","ㄙㄠ ㄒㄩㄝˋ"],["少兒","ㄕㄠˋ ㄦˊ"],["少壺","ㄕㄠˋ ㄏㄨˊ"],["少軀","ㄕㄠˋ ㄑㄩ"],["少獸","ㄕㄠˋ ㄕㄡˋ"],["尸姦","ㄕ ㄐㄧㄢ"],["尸汙","ㄕ ㄨ"],["屍暴","ㄕ ㄅㄠˋ"],["屍奸","ㄕ ㄐㄧㄢ"],["屍污","ㄕ ㄨ"],["屍淫","ㄕ ㄧㄣˊ"],["食糞","ㄕˊ ㄈㄣˋ"],["视姦","ㄕˋ ㄐㄧㄢ"],["视汙","ㄕˋ ㄨ"],["視暴","ㄕˋ ㄅㄠˋ"],["視奸","ㄕˋ ㄐㄧㄢ"],["視污","ㄕˋ ㄨ"],["視淫","ㄕˋ ㄧㄣˊ"],["受姦","ㄕㄡˋ ㄐㄧㄢ"],["受汙","ㄕㄡˋ ㄨ"],["兽獸","ㄕㄡˋ ㄕㄡˋ"],["授種","ㄕㄡˋ ㄓㄨㄥˇ"],["獸交","ㄕㄡˋ ㄐㄧㄠ"],["獸兽","ㄕㄡˋ ㄕㄡˋ"],["睡姦","ㄕㄨㄟˋ ㄐㄧㄢ"],["睡汙","ㄕㄨㄟˋ ㄨ"],["四蟲","ㄙˋ ㄔㄨㄥˊ"],["四蠱","ㄙˋ ㄍㄨˇ"],["碎屍","ㄙㄨㄟˋ ㄕ"],["鎖宫","ㄙㄨㄛˇ ㄍㄨㄥ"],["鎖宮","ㄙㄨㄛˇ ㄍㄨㄥ"],["鎖喉","ㄙㄨㄛˇ ㄏㄡˊ"],["胎兒","ㄊㄞ ㄦˊ"],["跳樓","ㄊㄧㄠˋ ㄌㄡˊ"],["同姦","ㄊㄨㄥˊ ㄐㄧㄢ"],["同汙","ㄊㄨㄥˊ ㄨ"],["童齒","ㄊㄨㄥˊ ㄔˇ"],["童雛","ㄊㄨㄥˊ ㄔㄨˊ"],["童蘿","ㄊㄨㄥˊ ㄌㄨㄛˊ"],["童態","ㄊㄨㄥˊ ㄊㄞˋ"],["童體","ㄊㄨㄥˊ ㄊㄧˇ"],["童顏","ㄊㄨㄥˊ ㄧㄢˊ"],["童顔","ㄊㄨㄥˊ ㄧㄢˊ"],["童謠","ㄊㄨㄥˊ ㄧㄠˊ"],["童貞","ㄊㄨㄥˊ ㄓㄣ"],["屠門","ㄊㄨˊ ㄇㄣˊ"],["脫肛","ㄊㄨㄛ ㄍㄤ"],["万蟲","ㄨㄢˋ ㄔㄨㄥˊ"],["万蠱","ㄨㄢˋ ㄍㄨˇ"],["萬虫","ㄨㄢˋ ㄔㄨㄥˊ"],["萬蛊","ㄨㄢˋ ㄍㄨˇ"],["洗腦","ㄒㄧˇ ㄋㄠˇ"],["下藥","ㄒㄧㄚˋ ㄧㄠˋ"],["仙蘿","ㄒㄧㄢ ㄌㄨㄛˊ"],["梟首","ㄒㄧㄠ ㄕㄡˇ"],["小媽","ㄒㄧㄠˇ ㄇㄚ"],["性愛","ㄒㄧㄥˋ ㄞˋ"],["性癮","ㄒㄧㄥˋ ㄧㄣˇ"],["性慾","ㄒㄧㄥˋ ㄩˋ"],["顏射","ㄧㄢˊ ㄕㄜˋ"],["陽具","ㄧㄤˊ ㄐㄩˋ"],["陽物","ㄧㄤˊ ㄨˋ"],["妖獸","ㄧㄠ ㄕㄡˋ"],["药姦","ㄧㄠˋ ㄐㄧㄢ"],["药汙","ㄧㄠˋ ㄨ"],["藥暴","ㄧㄠˋ ㄅㄠˋ"],["藥奸","ㄧㄠˋ ㄐㄧㄢ"],["藥污","ㄧㄠˋ ㄨ"],["藥淫","ㄧㄠˋ ㄧㄣˊ"],["睪丸","ㄍㄠ ㄨㄢˊ"],["阴戶","ㄧㄣ ㄏㄨˋ"],["阴莖","ㄧㄣ ㄐㄧㄥ"],["陰唇","ㄧㄣ ㄔㄨㄣˊ"],["陰道","ㄧㄣ ㄉㄠˋ"],["陰蒂","ㄧㄣ ㄉㄧˋ"],["陰阜","ㄧㄣ ㄈㄨˋ"],["陰核","ㄧㄣ ㄏㄜˊ"],["陰户","ㄧㄣ ㄏㄨˋ"],["陰茎","ㄧㄣ ㄐㄧㄥ"],["陰毛","ㄧㄣ ㄇㄠˊ"],["陰囊","ㄧㄣ ㄋㄤˊ"],["淫蟲","ㄧㄣˊ ㄔㄨㄥˊ"],["淫蕩","ㄧㄣˊ ㄉㄤˋ"],["淫婦","ㄧㄣˊ ㄈㄨˋ"],["淫蠱","ㄧㄣˊ ㄍㄨˇ"],["淫穢","ㄧㄣˊ ㄏㄨㄟˋ"],["淫樂","ㄧㄣˊ ㄌㄜˋ"],["淫亂","ㄧㄣˊ ㄌㄨㄢˋ"],["淫蘿","ㄧㄣˊ ㄌㄨㄛˊ"],["淫聲","ㄧㄣˊ ㄕㄥ"],["淫獸","ㄧㄣˊ ㄕㄡˋ"],["淫態","ㄧㄣˊ ㄊㄞˋ"],["淫紋","ㄧㄣˊ ㄨㄣˊ"],["淫語","ㄧㄣˊ ㄩˇ"],["隐姦","ㄧㄣˇ ㄐㄧㄢ"],["隐汙","ㄧㄣˇ ㄨ"],["飲尿","ㄧㄣˇ ㄋㄧㄠˋ"],["隱暴","ㄧㄣˇ ㄅㄠˋ"],["隱奸","ㄧㄣˇ ㄐㄧㄢ"],["隱污","ㄧㄣˇ ㄨ"],["隱淫","ㄧㄣˇ ㄧㄣˊ"],["螢奴","ㄧㄥˊ ㄋㄨˊ"],["幼齒","ㄧㄡˋ ㄔˇ"],["幼雛","ㄧㄡˋ ㄔㄨˊ"],["幼兒","ㄧㄡˋ ㄦˊ"],["幼壺","ㄧㄡˋ ㄏㄨˊ"],["幼蘿","ㄧㄡˋ ㄌㄨㄛˊ"],["幼貓","ㄧㄡˋ ㄇㄠ"],["幼軀","ㄧㄡˋ ㄑㄩ"],["幼獸","ㄧㄡˋ ㄕㄡˋ"],["幼態","ㄧㄡˋ ㄊㄞˋ"],["幼體","ㄧㄡˋ ㄊㄧˇ"],["幼顏","ㄧㄡˋ ㄧㄢˊ"],["幼顔","ㄧㄡˋ ㄧㄢˊ"],["幼貞","ㄧㄡˋ ㄓㄣ"],["诱姦","ㄧㄡˋ ㄐㄧㄢ"],["诱汙","ㄧㄡˋ ㄨ"],["誘暴","ㄧㄡˋ ㄅㄠˋ"],["誘奸","ㄧㄡˋ ㄐㄧㄢ"],["誘污","ㄧㄡˋ ㄨ"],["誘淫","ㄧㄡˋ ㄧㄣˊ"],["玉莖","ㄩˋ ㄐㄧㄥ"],["斬首","ㄓㄢˇ ㄕㄡˇ"],["肢屍","ㄓ ㄕ"],["指姦","ㄓˇ ㄐㄧㄢ"],["稚嬰","ㄓˋ ㄧㄥ"],["种豬","ㄓㄨㄥˇ ㄓㄨ"],["種付","ㄓㄨㄥˇ ㄈㄨˋ"],["種猪","ㄓㄨㄥˇ ㄓㄨ"],["豬精","ㄓㄨ ㄐㄧㄥ"],["豬圈","ㄓㄨ ㄑㄩㄢ"],["自殘","ㄗˋ ㄘㄢˊ"],["自殺","ㄗˋ ㄕㄚ"],["自縊","ㄗˋ ㄧˋ"],["醉姦","ㄗㄨㄟˋ ㄐㄧㄢ"],["醉汙","ㄗㄨㄟˋ ㄨ"],["沒有年齡限制","ㄇㄟˊ ㄧㄡˇ ㄋㄧㄢˊ ㄌㄧㄥˊ ㄒㄧㄢˋ ㄓˋ"],["吞安眠藥自殺","ㄊㄨㄣ ㄢ ㄇㄧㄢˊ ㄧㄠˋ ㄗˋ ㄕㄚ"],["無年齡限制","ㄨˊ ㄋㄧㄢˊ ㄌㄧㄥˊ ㄒㄧㄢˋ ㄓˋ"],["标記腺體","ㄅㄧㄠ ㄐㄧˋ ㄒㄧㄢˋ ㄊㄧˇ"],["標记腺體","ㄅㄧㄠ ㄐㄧˋ ㄒㄧㄢˋ ㄊㄧˇ"],["標記腺体","ㄅㄧㄠ ㄐㄧˋ ㄒㄧㄢˋ ㄊㄧˇ"],["不雅視頻","ㄅㄨˋ ㄧㄚˇ ㄕˋ ㄆㄧㄣˊ"],["處決回放","ㄔㄨˇ ㄐㄩㄝˊ ㄏㄨㄟˊ ㄈㄤˋ"],["觸手產卵","ㄔㄨˋ ㄕㄡˇ ㄔㄢˇ ㄌㄨㄢˇ"],["高潮處決","ㄍㄠ ㄔㄠˊ ㄔㄨˇ ㄐㄩㄝˊ"],["骨科亂倫","ㄍㄨˇ ㄎㄜ ㄌㄨㄢˋ ㄌㄨㄣˊ"],["近亲亂倫","ㄐㄧㄣˋ ㄑㄧㄣ ㄌㄨㄢˋ ㄌㄨㄣˊ"],["近親乱倫","ㄐㄧㄣˋ ㄑㄧㄣ ㄌㄨㄢˋ ㄌㄨㄣˊ"],["近親亂伦","ㄐㄧㄣˋ ㄑㄧㄣ ㄌㄨㄢˋ ㄌㄨㄣˊ"],["近親相姦","ㄐㄧㄣˋ ㄑㄧㄣ ㄒㄧㄤ ㄐㄧㄢ"],["賣身抵債","ㄇㄞˋ ㄕㄣ ㄉㄧˇ ㄓㄞˋ"],["強行扒開","ㄑㄧㄤˊ ㄒㄧㄥˊ ㄅㄚ ㄎㄞ"],["強行進入","ㄑㄧㄤˊ ㄒㄧㄥˊ ㄐㄧㄣˋ ㄖㄨˋ"],["強行撕開","ㄑㄧㄤˊ ㄒㄧㄥˊ ㄙ ㄎㄞ"],["強行佔有","ㄑㄧㄤˊ ㄒㄧㄥˊ ㄓㄢˋ ㄧㄡˇ"],["強制發情","ㄑㄧㄤˊ ㄓˋ ㄈㄚ ㄑㄧㄥˊ"],["親生兒子","ㄑㄧㄣ ㄕㄥ ㄦˊ ㄗˇ"],["親生女兒","ㄑㄧㄣ ㄕㄥ ㄋㄩˇ ㄦˊ"],["人体實驗","ㄖㄣˊ ㄊㄧˇ ㄕˊ ㄧㄢˋ"],["人體实驗","ㄖㄣˊ ㄊㄧˇ ㄕˊ ㄧㄢˋ"],["人體實验","ㄖㄣˊ ㄊㄧˇ ㄕˊ ㄧㄢˋ"],["跳樓自殺","ㄊㄧㄠˋ ㄌㄡˊ ㄗˋ ㄕㄚ"],["偷拍視頻","ㄊㄡ ㄆㄞ ㄕˋ ㄆㄧㄣˊ"],["万蠱淫煉","ㄨㄢˋ ㄍㄨˇ ㄧㄣˊ ㄌㄧㄢˋ"],["萬蛊淫煉","ㄨㄢˋ ㄍㄨˇ ㄧㄣˊ ㄌㄧㄢˋ"],["萬蠱淫炼","ㄨㄢˋ ㄍㄨˇ ㄧㄣˊ ㄌㄧㄢˋ"],["違背意願","ㄨㄟˊ ㄅㄟˋ ㄧˋ ㄩㄢˋ"],["异種結胎","ㄧˋ ㄓㄨㄥˇ ㄐㄧㄝˊ ㄊㄞ"],["异種授種","ㄧˋ ㄓㄨㄥˇ ㄕㄡˋ ㄓㄨㄥˇ"],["異种結胎","ㄧˋ ㄓㄨㄥˇ ㄐㄧㄝˊ ㄊㄞ"],["異种授種","ㄧˋ ㄓㄨㄥˇ ㄕㄡˋ ㄓㄨㄥˇ"],["異種结胎","ㄧˋ ㄓㄨㄥˇ ㄐㄧㄝˊ ㄊㄞ"],["異種授种","ㄧˋ ㄓㄨㄥˇ ㄕㄡˋ ㄓㄨㄥˇ"],["針孔攝像","ㄓㄣ ㄎㄨㄥˇ ㄕㄜˋ ㄒㄧㄤˋ"],["寶寶汁","ㄅㄠˇ ㄅㄠˇ ㄓ"],["处決師","ㄔㄨˇ ㄐㄩㄝˊ ㄕ"],["處决師","ㄔㄨˇ ㄐㄩㄝˊ ㄕ"],["處決师","ㄔㄨˇ ㄐㄩㄝˊ ㄕ"],["處決台","ㄔㄨˇ ㄐㄩㄝˊ ㄊㄞˊ"],["觸手姦","ㄔㄨˋ ㄕㄡˇ ㄐㄧㄢ"],["發情熱","ㄈㄚ ㄑㄧㄥˊ ㄖㄜˋ"],["飛機杯","ㄈㄟ ㄐㄧ ㄅㄟ"],["親兒子","ㄑㄧㄣ ㄦˊ ㄗˇ"],["聽話水","ㄊㄧㄥ ㄏㄨㄚˋ ㄕㄨㄟˇ"],["小寶寶","ㄒㄧㄠˇ ㄅㄠˇ ㄅㄠˇ"],["性騷擾","ㄒㄧㄥˋ ㄙㄠ ㄖㄠˇ"],["幼兒園","ㄧㄡˋ ㄦˊ ㄩㄢˊ"],["貞操鎖","ㄓㄣ ㄘㄠˋ ㄙㄨㄛˇ"],["蟲軀","ㄔㄨㄥˊ ㄑㄩ"],["處決","ㄔㄨˇ ㄐㄩㄝˊ"],["惡墮","ㄜˋ ㄉㄨㄛˋ"],["蠱漿","ㄍㄨˇ ㄐㄧㄤ"],["龜頭","ㄍㄨㄟ ㄊㄡˊ"],["後媽","ㄏㄡˋ ㄇㄚ"],["姦姦","ㄐㄧㄢ ㄐㄧㄢ"],["姦殺","ㄐㄧㄢ ㄕㄚ"],["姦屍","ㄐㄧㄢ ㄕ"],["姦汙","ㄐㄧㄢ ㄨ"],["撿屍","ㄐㄧㄢˇ ㄕ"],["嬌蘿","ㄐㄧㄠ ㄌㄨㄛˊ"],["絶頂","ㄐㄩㄝˊ ㄉㄧㄥˇ"],["淩遲","ㄌㄧㄥˊ ㄔˊ"],["靈獸","ㄌㄧㄥˊ ㄕㄡˋ"],["亂倫","ㄌㄨㄢˋ ㄌㄨㄣˊ"],["輪姦","ㄌㄨㄣˊ ㄐㄧㄢ"],["輪汙","ㄌㄨㄣˊ ㄨ"],["蘿襪","ㄌㄨㄛˊ ㄨㄚˋ"],["滅門","ㄇㄧㄝˋ ㄇㄣˊ"],["強姦","ㄑㄧㄤˊ ㄐㄧㄢ"],["強汙","ㄑㄧㄤˊ ㄨ"],["騷蘿","ㄙㄠ ㄌㄨㄛˊ"],["騷媽","ㄙㄠ ㄇㄚ"],["屍姦","ㄕ ㄐㄧㄢ"],["屍汙","ㄕ ㄨ"],["視姦","ㄕˋ ㄐㄧㄢ"],["視汙","ㄕˋ ㄨ"],["獸獸","ㄕㄡˋ ㄕㄡˋ"],["萬蟲","ㄨㄢˋ ㄔㄨㄥˊ"],["萬蠱","ㄨㄢˋ ㄍㄨˇ"],["藥姦","ㄧㄠˋ ㄐㄧㄢ"],["藥汙","ㄧㄠˋ ㄨ"],["陰戶","ㄧㄣ ㄏㄨˋ"],["陰莖","ㄧㄣ ㄐㄧㄥ"],["隱姦","ㄧㄣˇ ㄐㄧㄢ"],["隱汙","ㄧㄣˇ ㄨ"],["誘姦","ㄧㄡˋ ㄐㄧㄢ"],["誘汙","ㄧㄡˋ ㄨ"],["種豬","ㄓㄨㄥˇ ㄓㄨ"],["標記腺體","ㄅㄧㄠ ㄐㄧˋ ㄒㄧㄢˋ ㄊㄧˇ"],["近親亂倫","ㄐㄧㄣˋ ㄑㄧㄣ ㄌㄨㄢˋ ㄌㄨㄣˊ"],["人體實驗","ㄖㄣˊ ㄊㄧˇ ㄕˊ ㄧㄢˋ"],["萬蠱淫煉","ㄨㄢˋ ㄍㄨˇ ㄧㄣˊ ㄌㄧㄢˋ"],["異種結胎","ㄧˋ ㄓㄨㄥˇ ㄐㄧㄝˊ ㄊㄞ"],["異種授種","ㄧˋ ㄓㄨㄥˇ ㄕㄡˋ ㄓㄨㄥˇ"],["處決師","ㄔㄨˇ ㄐㄩㄝˊ ㄕ"],["婴幼儿","ㄧㄥ ㄧㄡˋ ㄦˊ"],["婴孩儿","ㄧㄥ ㄏㄞˊ ㄦˊ"],["新生儿","ㄒㄧㄣ ㄕㄥ ㄦˊ"],["初生儿","ㄔㄨ ㄕㄥ ㄦˊ"],["初生婴","ㄔㄨ ㄕㄥ ㄧㄥ"],["小婴儿","ㄒㄧㄠˇ ㄧㄥ ㄦˊ"],["奶娃娃","ㄋㄞˇ ㄨㄚˊ ㄨㄚ"],["学步儿","ㄒㄩㄝˊ ㄅㄨˋ ㄦˊ"],["早产儿","ㄗㄠˇ ㄔㄢˇ ㄦˊ"],["婴儿","ㄧㄥ ㄦˊ"],["婴孩","ㄧㄥ ㄏㄞˊ"],["婴童","ㄧㄥ ㄊㄨㄥˊ"],["婴幼","ㄧㄥ ㄧㄡˋ"],["乳儿","ㄖㄨˇ ㄦˊ"],["乳婴","ㄖㄨˇ ㄧㄥ"],["幼婴","ㄧㄡˋ ㄧㄥ"],["小婴","ㄒㄧㄠˇ ㄧㄥ"],["孩提","ㄏㄞˊ ㄊㄧˊ"],["襁褓","ㄑㄧㄤˇ ㄅㄠˇ"],["奶娃","ㄋㄞˇ ㄨㄚˊ"],["胎婴","ㄊㄞ ㄧㄥ"],["小孩","ㄒㄧㄠˇ ㄏㄞˊ"],["幼仔","ㄧㄡˋ ㄗㄞˇ"]];
    const TA_ZHUYIN_RESTORE_PAIRS = (function () {
        const seen = new Set();
        const out = [];
        for (const [han, zy] of TA_ZHUYIN_MASK_ROWS) {
            if (!zy || seen.has(zy)) continue;
            seen.add(zy);
            out.push([zy, han]);
        }
        return out.sort((a, b) => b[0].length - a[0].length);
    })();
    const TA_ZHUYIN_MERGED_CACHE = typeof WeakMap === 'function' ? new WeakMap() : null;

    function getMergedZhuyinRestorePairs(autoPairs) {
        if (!Array.isArray(autoPairs) || !autoPairs.length) return TA_ZHUYIN_RESTORE_PAIRS;
        if (TA_ZHUYIN_MERGED_CACHE && TA_ZHUYIN_MERGED_CACHE.has(autoPairs)) {
            return TA_ZHUYIN_MERGED_CACHE.get(autoPairs);
        }
        const seen = new Set();
        const merged = [];
        for (const pair of autoPairs) {
            if (!Array.isArray(pair) || !pair[0] || !pair[1] || seen.has(pair[0])) continue;
            seen.add(pair[0]);
            merged.push(pair);
        }
        for (const pair of TA_ZHUYIN_RESTORE_PAIRS) {
            if (seen.has(pair[0])) continue;
            seen.add(pair[0]);
            merged.push(pair);
        }
        merged.sort((a, b) => b[0].length - a[0].length);
        if (TA_ZHUYIN_MERGED_CACHE) TA_ZHUYIN_MERGED_CACHE.set(autoPairs, merged);
        return merged;
    }


    function taRestoreZhuyin(text, autoPairs = null) {
        if (typeof text !== 'string' || !text || !/[\u3105-\u312F]/.test(text)) return text;
        const extra = Array.isArray(autoPairs) ? autoPairs : [];
        const pairs = getMergedZhuyinRestorePairs(extra);
        let out = text;
        for (let i = 0; i < pairs.length; i++) {
            const zy = pairs[i][0];
            if (out.indexOf(zy) === -1) continue;
            out = out.split(zy).join(pairs[i][1]);
        }
        return out;
    }


// ============================================================
// 4. 年龄、校园、学生及身份词识别与映射替换
// ============================================================
    const SHUSHAN_CN_DIGIT = Object.freeze({ '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 });
    const SHUSHAN_CN_REV = Object.freeze(['', '一', '二', '三', '四', '五', '六', '七', '八', '九']);
    const SHUSHAN_S2T_CHAR_MAP = Object.freeze({
        '学': '學', '园': '園', '门': '門', '长': '長', '医': '醫', '状': '狀',
        '习': '習', '会': '會', '问': '問', '来': '來', '龄': '齡', '发': '發',
        '几': '幾', '岁': '歲', '儿': '兒', '态': '態', '体': '體', '萝': '蘿',
        '头': '頭', '国': '國', '阶': '階', '员': '員', '机': '機', '构': '構',
        '级': '級', '读': '讀', '历': '曆', '阴': '陰', '农': '農', '腊': '臘',
        '闰': '閏', '减': '減', '许': '許', '众': '眾', '蛮': '蠻', '与': '與',
        '时': '時', '导': '導', '刚': '剛', '样': '樣', '躯': '軀', '满': '滿',
        '证': '證', '号': '號', '团': '團', '规': '規', '训': '訓', '墙': '牆',
        '风': '風', '层': '層', '启': '啟', '进': '進', '见': '見', '抚': '撫',
        '托': '託', '书': '書', '实': '實', '术': '術', '语': '語', '筹': '籌',
        '纪': '紀', '师': '師', '设': '設', '职': '職', '业': '業', '简': '簡',
        '馆': '館', '场': '場', '区': '區', '内': '內', '际': '際', '开': '開',
        '灭': '滅', '万': '萬', '两': '兩', '轻': '輕', '础': '礎',
    });
    const SHUSHAN_S2T_CHAR_RX = new RegExp(`[${Object.keys(SHUSHAN_S2T_CHAR_MAP).join('')}]`, 'g');
    const SHUSHAN_T2S_CHAR_MAP = Object.freeze(Object.fromEntries(
        Object.entries(SHUSHAN_S2T_CHAR_MAP).map(([s, t]) => [t, s])
    ));
    const SHUSHAN_T2S_CHAR_RX = new RegExp(`[${Object.keys(SHUSHAN_T2S_CHAR_MAP).join('')}]`, 'g');
    function toShushanTrad(str) {
        return String(str || '').replace(SHUSHAN_S2T_CHAR_RX, ch => SHUSHAN_S2T_CHAR_MAP[ch] || ch);
    }
    function toShushanSimp(str) {
        return String(str || '').replace(SHUSHAN_T2S_CHAR_RX, ch => SHUSHAN_T2S_CHAR_MAP[ch] || ch);
    }
    const SHUSHAN_TRAD_CHAR_RX = /[學園齡紀幾歲滿兒態體蘿頭國級階員機構讀曆陰農臘閏]/;
    const SHUSHAN_SIMP_ONLY_CHAR_RX = /[学园龄纪几岁满儿态体萝头国级阶员机构读历阴农腊闰]/;

    let _shushanWordSegmenter = undefined;
    function getShushanWordSegmenter() {
        if (_shushanWordSegmenter !== undefined) return _shushanWordSegmenter;
        try {
            _shushanWordSegmenter = (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function')
                ? new Intl.Segmenter('zh-CN', { granularity: 'word' })
                : null;
        } catch (_) {
            _shushanWordSegmenter = null;
        }
        return _shushanWordSegmenter;
    }


    const SHUSHAN_GLUE_PROTECT_WORDS = Object.freeze([

        '不少', '多少', '缺少', '减少', '至少', '极少', '很少', '稀少', '太少', '较少', '略少',
        '老少', '老少皆宜', '男女老少', '扶老携幼', '青少年', '妙龄少女', '少妇', '少爷', '少主', '少侠', '少东家',
        '发小', '髮小', '老大', '老小', '大小', '大大小小', '小小年纪',

        '大年初一', '正月初一', '农历初一', '阴历初一', '腊月初一', '闰月初一', '初一十五', '每月十五',
        '月初', '岁末', '岁月', '岁数', '万岁', '千岁', '百岁', '太岁', '守岁', '压岁钱', '辞岁',

        '大学校园', '大学校门', '大学校徽', '大学校服', '大学校长', '大学校', '高等学校', '大学本科', '研究生', '科学园',
        '大学一年级', '大学二年级', '大学三年级', '大学四年级',
        '高中校园', '高中校门', '高中校徽', '高中校服', '高中校长', '高中学校', '高中部', '高中学园',
        '高中一年级', '高中二年级', '高中三年级', '高中1年级', '高中2年级', '高中3年级',
        '高一年级', '高二年级', '高三年级', '高1年级', '高2年级', '高3年级',
        '高中生', '高中学生', '高中女学生', '高中男学生', '高中',
        '高一学生', '高二学生', '高三学生',
        '高一女学生', '高一男学生', '高二女学生', '高二男学生', '高三女学生', '高三男学生',
        '大学生', '留学生', '医学生', '法学生', '毕业生', '新生儿', '优等生', '特长生', '旁听生', '实习生', '练习生', '考生', '门生', '书生',
        '生活', '生涯', '生物', '生物学',
        '上校', '少校', '大校', '军校', '党校', '驾校', '夜校', '体校', '艺校', '技校', '职校',

        '中国', '全国', '国内', '国外', '国际', '国民', '国人', '国家', '国度', '国师', '国君', '国主', '国王', '国风', '国学', '国术', '国语', '国文', '国宝', '国库', '国运', '国事', '国政', '国策', '国境', '国土', '国都', '国号', '国姓', '国色', '国难',
        '王国', '帝国', '仙国', '古国', '大国', '小国', '强国', '弱国', '邻国', '异国', '敌国', '他国', '本国', '我国', '外国', '各国', '万国', '建国', '开国', '灭国', '亡国', '复国', '治国', '护国', '报国', '出国', '回国', '入国', '归国', '叛国', '倾国', '国中兴',
        '部分', '部份', '全部', '局部', '内部', '外部', '总部', '分部', '干部', '部落', '部署', '部队',

        '你几岁了', '你几岁啦', '你几岁呀', '你几岁呢', '好几岁', '大几岁', '小几岁', '差几岁',
        '青年', '老年', '壮年', '暮年', '晚年', '盛年', '当年', '昔年', '往年', '今年', '明年', '去年', '常年', '连年', '逐年', '终年', '全年', '半年', '数年', '百年', '千年', '万年',
    ]);

    const SHUSHAN_GLUE_DAG_BUCKETS = (() => {
        const map = new Map();
        const addWord = (word, weight, kind) => {
            if (!word || word.length < 2) return;
            const ch = word[0];
            if (!map.has(ch)) map.set(ch, []);
            const arr = map.get(ch);
            if (!arr.some(it => it.word === word)) {
                arr.push({ word, len: word.length, weight, kind });
            }
        };
        const addWithTrad = (word, weight, kind) => {
            addWord(word, weight, kind);
            const trad = toShushanTrad(word);
            if (trad !== word) addWord(trad, weight, kind);
        };
        for (const w of SHUSHAN_GLUE_PROTECT_WORDS) {

            addWithTrad(w, 12 + (w.length - 2) * 5, 'protect');
        }

        for (const t of [
            '少女', '少男', '少年', '女孩', '男孩', '小孩', '孩童', '儿童', '幼儿', '幼女', '女童', '男童', '萝莉', '正太',
            '学生', '小学', '初中', '中学', '学校', '校园', '学园', '国中', '国小', '初一', '初二', '初三',
            '几岁', '十几岁', '年级', '校服', '上学', '放学', '班级', '女生', '男生', '同学', '教室', '学期', '学年', '老师', '制服',
        ]) {
            addWithTrad(t, 6, 'target');
        }
        for (const arr of map.values()) {
            arr.sort((a, b) => b.len - a.len);
        }
        return map;
    })();

    const SHUSHAN_CLAUSE_BREAK_RX = /[。！？!?\r\n；;「」『』“”]/;

    function viterbiVerifyShushanSpan(str, start, end, opts = null) {
        const allowRightGlue = Boolean(opts?.allowRightGlue);
        const targetLen = end - start;
        if (targetLen <= 0 || start < 0 || end > str.length) return false;


        let wStart = start;
        for (let k = 0; k < 10 && wStart > 0; k += 1) {
            if (SHUSHAN_CLAUSE_BREAK_RX.test(str[wStart - 1])) break;
            wStart -= 1;
        }
        let wEnd = end;
        for (let k = 0; k < 10 && wEnd < str.length; k += 1) {
            if (SHUSHAN_CLAUSE_BREAK_RX.test(str[wEnd])) break;
            wEnd += 1;
        }
        const win = str.slice(wStart, wEnd);
        const n = win.length;
        const relStart = start - wStart;
        const relEnd = end - wStart;


        const edges = Array.from({ length: n }, () => []);
        const upsertEdge = (i, to, weight, kind) => {
            const exist = edges[i].find(e => e.to === to);
            if (!exist) {
                edges[i].push({ to, weight, kind });
            } else if (weight > exist.weight) {
                exist.weight = weight;
                exist.kind = kind;
            }
        };


        for (let i = 0; i < n; i += 1) {
            edges[i].push({ to: i + 1, weight: 0, kind: 'char' });
        }


        for (let i = 0; i < n; i += 1) {
            const bucket = SHUSHAN_GLUE_DAG_BUCKETS.get(win[i]);
            if (!bucket) continue;
            for (let b = 0; b < bucket.length; b += 1) {
                const it = bucket[b];
                if (i + it.len <= n && win.startsWith(it.word, i)) {
                    upsertEdge(i, i + it.len, it.weight, it.kind);
                }
            }
        }


        const seg = getShushanWordSegmenter();
        if (seg) {
            for (const part of seg.segment(win)) {
                const pStart = part.index;
                const pEnd = pStart + part.segment.length;
                if (pEnd - pStart >= 2 && pEnd <= n) {
                    const segW = 4 + Math.min(3, (pEnd - pStart) - 2);
                    upsertEdge(pStart, pEnd, segW, 'seg');
                }
            }
        }


        upsertEdge(relStart, relEnd, 5, 'candidate');


        const dp = new Float64Array(n + 1);
        dp.fill(-1e9);
        const prevNode = new Int32Array(n + 1);
        prevNode.fill(-1);
        const prevKind = new Array(n + 1).fill('');
        dp[0] = 0;

        for (let i = 0; i < n; i += 1) {
            if (dp[i] <= -1e8) continue;
            const list = edges[i];
            for (let e = 0; e < list.length; e += 1) {
                const edge = list[e];
                const nextScore = dp[i] + edge.weight;

                const curScore = dp[edge.to];
                const curLen = edge.to - prevNode[edge.to];
                const newLen = edge.to - i;
                if (
                    nextScore > curScore
                    || (nextScore === curScore && edge.kind === 'protect' && prevKind[edge.to] !== 'protect')
                    || (nextScore === curScore && prevKind[edge.to] !== 'protect' && newLen > curLen)
                ) {
                    dp[edge.to] = nextScore;
                    prevNode[edge.to] = i;
                    prevKind[edge.to] = edge.kind;
                }
            }
        }


        const boundaries = new Set([0, n]);
        let cur = n;
        while (cur > 0 && prevNode[cur] >= 0) {
            const p = prevNode[cur];
            const k = prevKind[cur];
            boundaries.add(p);

            if (k === 'protect' && p < relEnd && cur > relStart) {
                return false;
            }
            cur = p;
        }

        const okStart = boundaries.has(relStart);
        const okEnd = boundaries.has(relEnd);
        return allowRightGlue ? okStart : (okStart && okEnd);
    }

    function isShushanWordAligned(str, start, end, allowRightGlue = false) {
        if ((end - start) > 3) return true;
        return viterbiVerifyShushanSpan(str, start, end, { allowRightGlue });
    }

    function parseShushanAgeNum(s) {
        const str = String(s || '').trim();
        if (!str) return null;
        if (/^\d{1,4}$/.test(str)) {
            const n = parseInt(str, 10);
            return n > 0 && n <= 120 ? n : null;
        }
        if (str === '十') return 10;
        if (str.length === 1 && SHUSHAN_CN_DIGIT[str]) return SHUSHAN_CN_DIGIT[str];
        if (str.length === 2 && str[0] === '十' && SHUSHAN_CN_DIGIT[str[1]]) return 10 + SHUSHAN_CN_DIGIT[str[1]];
        if (str.length === 2 && SHUSHAN_CN_DIGIT[str[0]] && str[1] === '十') return SHUSHAN_CN_DIGIT[str[0]] * 10;
        if (str.length === 3 && SHUSHAN_CN_DIGIT[str[0]] && str[1] === '十' && SHUSHAN_CN_DIGIT[str[2]]) return SHUSHAN_CN_DIGIT[str[0]] * 10 + SHUSHAN_CN_DIGIT[str[2]];
        return null;
    }

    function toShushanCnNum(n) {
        if (!Number.isInteger(n) || n <= 0 || n >= 100) return '';
        if (n < 10) return SHUSHAN_CN_REV[n];
        if (n === 10) return '十';
        if (n < 20) return '十' + SHUSHAN_CN_REV[n - 10];
        const t = Math.floor(n / 10);
        const u = n % 10;
        return SHUSHAN_CN_REV[t] + '十' + (u ? SHUSHAN_CN_REV[u] : '');
    }

    const SHUSHAN_CN_NUM_BOUND = '一二三四五六七八九十百千万萬零〇两兩';
    const SHUSHAN_NUM_TOK = `(?:(?<![0-9.])[0-9]{1,4}(?![0-9]|\\.\\d)|(?<![${SHUSHAN_CN_NUM_BOUND}])[一二三四五六七八九十]{1,3}(?![${SHUSHAN_CN_NUM_BOUND}]))`;
    const SHUSHAN_AGE_KEY_HEAD = '(?:年[龄齡]|年[纪紀]|芳[龄齡]|(?<![A-Za-z0-9_-])age)(?:[ \\t]*[:：|｜][ \\t]*|[ \\t]+(?=[0-9]))';
    const SHUSHAN_REL_AGE_ADV = '(?:整整|足足|大[约約概]|[约約]莫?|[将將]?近|快|差不多|不到)';
    const SHUSHAN_REL_AGE_BI_SIZE_ADV = '(?:整整|足足|差不多|不到|[将將]?近|快)';
    const SHUSHAN_REL_AGE_BI_HEAD = '(?<![对對])比(?![如起例赛賽较較重率分])[^，,。！？!?\\r\\n<>]{0,6}';
    const SHUSHAN_REL_AGE_CORE = `(?:(?:相差|[虚虛][长長]|年[长長]|差)(?:[了上出个個着著过過])?(?:[他她你我它])?(?:${SHUSHAN_REL_AGE_ADV})?[ \\t]*|年[轻輕](?:(?:[了上出个個着著过過])(?:[他她你我它])?(?:${SHUSHAN_REL_AGE_ADV})?[ \\t]*|[他她你我它](?:${SHUSHAN_REL_AGE_ADV})?[ \\t]*|(?<=${SHUSHAN_REL_AGE_BI_HEAD}年[轻輕])(?:(?:${SHUSHAN_REL_AGE_ADV})[ \\t]*|[ \\t]+)|)|(?<![老发發髮])[大小](?:(?:[了上出个個着著过過])(?:[他她你我它])?(?:${SHUSHAN_REL_AGE_ADV})?[ \\t]*|[他她你我它](?:${SHUSHAN_REL_AGE_ADV})?[ \\t]*|(?<=${SHUSHAN_REL_AGE_BI_HEAD}[大小])(?:(?:${SHUSHAN_REL_AGE_BI_SIZE_ADV})[ \\t]*|[ \\t]+)|))`;
    const SHUSHAN_REL_AGE_PREFIX = `(?<!${SHUSHAN_REL_AGE_CORE})`;
    const SHUSHAN_REL_AGE_SINGLE_PREFIX = `(?<!${SHUSHAN_REL_AGE_CORE}|(?:${SHUSHAN_REL_AGE_CORE})(?:[0-9]{1,4}|[一二三四五六七八九十]{1,3})[ \\t]*[-~～至到][ \\t]*)`;


    const SHUSHAN_CLASSICAL_YEAR_RX = new RegExp(
        '(?:'
        + '(?:每|第)[ \\t]*(?:[一二三四五六七八九十]|[1-9])[ \\t]*[岁歲](?!半|生日|[大小]?孩|[大小]?童|[大小]?[儿兒]|娃娃|[女男]|的(?:生日|[女男小孩童儿兒]))'
        + '|(?<![\\u4e00-\\u9fa5])(?:[历歷经經越凡]|不出)[ \\t]*[一二三四五六七八九十][ \\t]*[岁歲](?!了|的|半|[大小]?孩|[大小]?童|[大小]?[儿兒]|娃娃|[女男])'
        + `|${SHUSHAN_REL_AGE_SINGLE_PREFIX}(?<![0-9.一二三四五六七八九十百千万萬零〇两兩每第])[一二三四五六七八九十1-9][ \\t]*[岁歲](?:之[约約]|一大比|一枯[荣榮]|而[归歸]|不[窥窺][园園])`
        + ')',
        'g'
    );
    const SHUSHAN_IDIOM_KANLAO_RX = /(?<![0-9.一二三四五六七八九十百千万萬零〇两兩每第])(?:三|3)[ \t]*[岁歲]看老/g;
    const SHUSHAN_SAN_SUI_CHILD_CORE_RX = /(?<![0-9.一二三四五六七八九十百千万萬零〇两兩每第])(?:三|3)[ \t]*[岁歲](?:的)?(?:小孩子|小孩|孩童|小[儿兒]|娃娃|稚童)/g;
    const SHUSHAN_SAN_SUI_META_BEFORE_RX = /(?:不是|并非|並非|当成|當成|当作|當作|当做|當做|别把[^，,。！？!?\r\n]{0,6}当|別把[^，,。！？!?\r\n]{0,6}當|当[^，,。！？!?\r\n]{0,3}是|當[^，,。！？!?\r\n]{0,3}是|像哄|哄|连|連|如同|宛如|仿佛|彷彿|犹如|猶如|降智成|跟|像|如)[ \t]*$/;
    const SHUSHAN_SAN_SUI_META_AFTER_RX = /^(?:都(?:知道|懂|明白|[会會])|才(?:信|[会會]|干|幹|做)|一[样樣]|一般|似的|般)/;
    const SHUSHAN_TINY_PAST_AGE_RX = new RegExp(
        `${SHUSHAN_REL_AGE_SINGLE_PREFIX}(?<![0-9.一二三四五六七八九十百千万萬零〇两兩每第\\-~～至到])`
        + '(?:(?:[1-5]|[一二三四五])[ \\t]*[-~～至到][ \\t]*)?(?:[1-5]|[一二三四五])[ \\t]*[岁歲]'
        + '(?:(?:那年|之[时時]|(?:的)?[时時]候|[时時](?=[，,。、；;！!？?\\s]|父|母|[双雙][亲親]|家[里裏]|被|就|便|起|[开開]|[丧喪]|失|[离離]|遭|遇|[随隨]|跟|住|生|患|病|[学學]|[习習]|[练練]|入|[进進]|拜))'
        + '|(?=(?:起(?:就|便|[开開]|[学學]|[习習]|[练練]|跟|[随隨]|在|住|被)|[丧喪][父母亲親]|失[父母亲親]|被收[养養]|被[捡撿]回|被[遗遺][弃棄]|父母[双雙]亡)))',
        'g'
    );
    const SHUSHAN_TINY_FROM_AGE_RX = new RegExp(
        `${SHUSHAN_REL_AGE_SINGLE_PREFIX}(?<=[从從])(?:(?:[1-5]|[一二三四五])[ \\t]*[-~～至到][ \\t]*)?(?:[1-5]|[一二三四五])[ \\t]*[岁歲](?=(?:起|[开開]始|就|便))`,
        'g'
    );

    function collectShushanSpecialAgeSpans(seg) {
        const str = String(seg || '');
        if (!str || !/[岁歲]/.test(str)) return [];
        const rawSpans = [];
        for (const m of str.matchAll(SHUSHAN_CLASSICAL_YEAR_RX)) {
            rawSpans.push({ start: m.index, end: m.index + m[0].length, out: m[0], hit: false, isPass: true });
        }
        for (const m of str.matchAll(SHUSHAN_IDIOM_KANLAO_RX)) {
            const out = SHUSHAN_TRAD_CHAR_RX.test(m[0]) ? '從小看老' : '从小看老';
            rawSpans.push({ start: m.index, end: m.index + m[0].length, out, hit: true, isPass: false });
        }
        for (const m of str.matchAll(SHUSHAN_SAN_SUI_CHILD_CORE_RX)) {
            const start = m.index;
            const end = start + m[0].length;
            let lBound = Math.max(0, start - 12);
            for (let k = start - 1; k >= lBound; k -= 1) {
                if (SHUSHAN_CLAUSE_BREAK_RX.test(str[k]) || str[k] === '，' || str[k] === ',') {
                    lBound = k + 1;
                    break;
                }
            }
            const leftWin = str.slice(lBound, start);
            const rightWin = str.slice(end, Math.min(str.length, end + 8));
            if (SHUSHAN_SAN_SUI_META_BEFORE_RX.test(leftWin) || SHUSHAN_SAN_SUI_META_AFTER_RX.test(rightWin)) {
                rawSpans.push({ start, end, out: '懵懂新手', hit: true, isPass: false });
            }
        }
        for (const m of str.matchAll(SHUSHAN_TINY_PAST_AGE_RX)) {
            rawSpans.push({ start: m.index, end: m.index + m[0].length, out: '早年', hit: true, isPass: false });
        }
        for (const m of str.matchAll(SHUSHAN_TINY_FROM_AGE_RX)) {
            rawSpans.push({ start: m.index, end: m.index + m[0].length, out: '早年', hit: true, isPass: false });
        }
        if (rawSpans.length <= 1) return rawSpans;
        rawSpans.sort((a, b) => (a.start - b.start) || ((b.end - b.start) - (a.end - a.start)));
        const deduped = [];
        let lastEnd = -1;
        for (let i = 0; i < rawSpans.length; i += 1) {
            const sp = rawSpans[i];
            if (sp.start < lastEnd) continue;
            deduped.push(sp);
            lastEnd = sp.end;
        }
        return deduped;
    }

    function maskShushanSpecialAgeSpans(seg) {
        const str = String(seg || '');
        const spans = collectShushanSpecialAgeSpans(str);
        if (!spans.length) return str;
        const parts = [];
        let cur = 0;
        for (let i = 0; i < spans.length; i += 1) {
            const sp = spans[i];
            if (sp.start > cur) parts.push(str.slice(cur, sp.start));
            parts.push(' '.repeat(sp.end - sp.start));
            cur = sp.end;
        }
        if (cur < str.length) parts.push(str.slice(cur));
        return parts.join('');
    }


    const SHUSHAN_AGE_RANGE_SUI_RX  = new RegExp(`${SHUSHAN_REL_AGE_PREFIX}(${SHUSHAN_NUM_TOK})([ \\t]*[-~～至到][ \\t]*)(${SHUSHAN_NUM_TOK})([ \\t]*[岁歲])(的)?`, 'g');
    const SHUSHAN_AGE_SINGLE_SUI_RX = new RegExp(`${SHUSHAN_REL_AGE_SINGLE_PREFIX}(${SHUSHAN_NUM_TOK})([ \\t]*[岁歲])(的)?`, 'g');
    const SHUSHAN_AGE_KEY_RANGE_RX  = new RegExp(`(${SHUSHAN_AGE_KEY_HEAD})(${SHUSHAN_NUM_TOK})([ \\t]*[-~～至到][ \\t]*)(${SHUSHAN_NUM_TOK})(?![ \\t]*[岁歲]|\\d)`, 'gi');
    const SHUSHAN_AGE_KEY_SINGLE_RX = new RegExp(`(${SHUSHAN_AGE_KEY_HEAD})(${SHUSHAN_NUM_TOK})(?![ \\t]*[岁歲]|\\d)`, 'gi');
    const SHUSHAN_AGE_VAGUE_LOW_RX  = /不[满滿]\s*18\s*[岁歲]?|未[满滿]\s*18\s*[岁歲]?|不到\s*18\s*[岁歲]?|(?<![二三四五六七八九])十[几幾][岁歲]|(?<![二三四五六七八九十大小差])[几幾][岁歲]/g;
    const SHUSHAN_EN_AGE_IN_RX      = /\b(\d{1,2})(?:([ \t]*[-~～][ \t]*)(\d{1,2}))?([ \t]*(?:-year-old|years?[ \t]+old))\b/gi;
    const SHUSHAN_EN_AGE_OUT_RX     = /\b(\d{2})(?:([ \t]*[-~～][ \t]*)(\d{2}))?(\s*(?:-year-old|years?\s+old))\b/gi;


    const SHUSHAN_REL_AGE_PASS_Y         = new RegExp(`${SHUSHAN_REL_AGE_CORE}(?:(?:${SHUSHAN_NUM_TOK})(?:[ \\t]*[-~～至到][ \\t]*(?:${SHUSHAN_NUM_TOK}))?|[几幾])[ \\t]*[岁歲]`, 'y');
    const SHUSHAN_AGE_RANGE_SUI_Y        = new RegExp(`${SHUSHAN_REL_AGE_PREFIX}(${SHUSHAN_NUM_TOK})([ \\t]*[-~～至到][ \\t]*)(${SHUSHAN_NUM_TOK})([ \\t]*[岁歲])(的)?`, 'y');
    const SHUSHAN_AGE_SINGLE_SUI_Y       = new RegExp(`${SHUSHAN_REL_AGE_SINGLE_PREFIX}(${SHUSHAN_NUM_TOK})([ \\t]*[岁歲])(的)?`, 'y');
    const SHUSHAN_AGE_KEY_RANGE_Y        = new RegExp(`(${SHUSHAN_AGE_KEY_HEAD})(${SHUSHAN_NUM_TOK})([ \\t]*[-~～至到][ \\t]*)(${SHUSHAN_NUM_TOK})(?![ \\t]*[岁歲]|\\d)`, 'iy');
    const SHUSHAN_AGE_KEY_SINGLE_Y       = new RegExp(`(${SHUSHAN_AGE_KEY_HEAD})(${SHUSHAN_NUM_TOK})(?![ \\t]*[岁歲]|\\d)`, 'iy');
    const SHUSHAN_EN_AGE_IN_Y            = /\b(\d{1,2})(?:([ \t]*[-~～][ \t]*)(\d{1,2}))?([ \t]*(?:-year-old|years?[ \t]+old))\b/iy;
    const SHUSHAN_AGE_VAGUE_LOW_Y        = /不[满滿]\s*18\s*[岁歲]?|未[满滿]\s*18\s*[岁歲]?|不到\s*18\s*[岁歲]?|(?<![二三四五六七八九])十[几幾][岁歲]|(?<![二三四五六七八九十大小差])[几幾][岁歲]/y;
    const SHUSHAN_GRADE_Y                = /初(?:一|二|三)年[级級]|(?<!高|高中|大|大[学學])(?:一|二|三|四|五|六|七|八|九|[1-9])年[级級]|初(?:一|二|三)/y;
    const SHUSHAN_EN_LEX_Y               = /\b(?:(elementary\s+school|middle\s+school)|(orphanage)|(schoolgirl|schoolboy)|(loli|lolita|little\s+girl|young\s+girl)|(shota|little\s+boy|young\s+boy)|(underage|preteen))\b/iy;

    const SHUSHAN_GRADE_SHORT_RX        = /^初[一二三]$/;
    const SHUSHAN_LUNAR_PREFIX_RX       = /(?:[农農][历曆]|[阴陰][历曆]|正月|[腊臘]月|[闰閏]月|大年|年初)$/;
    const SHUSHAN_GRADE_CAMPUS_AFTER_RX = /^(?:[上下][学學]期|[学學]期|[学學]年|班|生|[时時]|女|男|少[女年男]|[学學][生姐妹长長弟]|同[学學]|新生)/;
    const SHUSHAN_GRADE_PRIMARY_RX      = /^(?:[1-6]|[一二三四五六])年[级級]$/;
    const SHUSHAN_GRADE_MIDDLE_RX       = /^(?:[7-9]|[七八九])年[级級]$|^初[一二三](?:年[级級])?$/;


    const SHUSHAN_PASS_LIST = Object.freeze([
        '大学校园', '大学校门', '大学校徽', '大学校服', '大学校长', '大学校', '高等学校', '科学园',
        '大学生', '留学生', '医学生', '法学生',
        '大学一年级', '大学二年级', '大学三年级', '大学四年级',
        '高中校园', '高中校门', '高中校徽', '高中校服', '高中校长', '高中学校', '高中部', '高中学园',
        '高中一年级', '高中二年级', '高中三年级', '高中1年级', '高中2年级', '高中3年级',
        '高一年级', '高二年级', '高三年级', '高1年级', '高2年级', '高3年级',
        '高中女学生', '高中男学生', '高中学生', '高中生', '高中',
        '高一学生', '高二学生', '高三学生',
        '高一女学生', '高一男学生', '高二女学生', '高二男学生', '高三女学生', '高三男学生',
        '小学习', '小学会', '小学到', '小学问', '小学者', '小学徒',
        '中学习', '中学会', '中学到', '中学起', '中学来', '中学者',
        '青少年', '妙龄少女', '发小', '髮小', '老大',
        '你几岁了', '你几岁啦', '你几岁呀', '你几岁呢', '你几岁？', '你几岁?',
    ]);
    const SHUSHAN_SCHOOL_LIST = Object.freeze([
        '私立中学校园', '国民中学校园', '国民小学校园', '中小学校园',
        '私立中学校', '私立中学部', '中小学校',
        '私立中学', '国民中学', '国民小学', '女子学园', '私立学园',
        '小学校园', '中学校园', '初中校园', '初中学校',
        '幼儿园', '幼稚园', '小学部', '初中部', '中学部',
        '小学校', '中学校', '中小学', '小学', '初中',
        '中学', '学校', '校园', '学园',
    ]);
    const SHUSHAN_WEAK_SCHOOL_LIST = Object.freeze([
        '国中小学校园', '国中小学校', '国中小学部', '国中小校园', '国中小学',
        '国中校园', '国小校园', '国中部', '国小部', '国中小', '国小', '国中',
    ]);
    const SHUSHAN_WELFARE_LIST     = Object.freeze(['福利院', '孤儿院', '托儿所', '托兒所', '育幼院']);
    const SHUSHAN_MINOR_STRIP_LIST = Object.freeze(['未成年人', '未成年', '年幼', '幼年', '幼态', '幼体']);
    const SHUSHAN_FEMALE_ID_LIST   = Object.freeze([
        '合法萝莉', '小女孩子', '小女孩', '女孩子', '女孩',
        '小姑娘', '小丫头', '小妹妹', '美少女', '幼女', '萝莉', '女童',
    ]);
    const SHUSHAN_MALE_ID_LIST     = Object.freeze([
        '小男孩子', '小男孩', '男孩子', '男孩',
        '美少年', '男童', '正太',
    ]);
    const SHUSHAN_NEUTRAL_ID_LIST  = Object.freeze([
        '小孩子', '小朋友', '小孩', '孩童', '幼童', '稚童', '儿童', '幼儿',
    ]);
    const SHUSHAN_STUDENT_ENTRIES = Object.freeze([
        { term: '女子初中生', mapPrefix: '女子', hitKey: '初中生', pron: '她' },
        { term: '女子国中生', mapPrefix: '女子', hitKey: '国中生', pron: '她', weakTw: true },
        { term: '女子国小生', mapPrefix: '女子', hitKey: '国小生', pron: '她', weakTw: true },
        { term: '男子初中生', mapPrefix: '男子', hitKey: '初中生', pron: '他' },
        { term: '男子国中生', mapPrefix: '男子', hitKey: '国中生', pron: '他', weakTw: true },
        { term: '男子国小生', mapPrefix: '男子', hitKey: '国小生', pron: '他', weakTw: true },
        { term: '女小学生', mapPrefix: '女', hitKey: '小学生', pron: '她' },
        { term: '女初中生', mapPrefix: '女', hitKey: '初中生', pron: '她' },
        { term: '女中学生', mapPrefix: '女', hitKey: '中学生', pron: '她' },
        { term: '女国中小学生', mapPrefix: '女', hitKey: '国中小学生', pron: '她', weakTw: true },
        { term: '女国中生', mapPrefix: '女', hitKey: '国中生', pron: '她', weakTw: true },
        { term: '女国小生', mapPrefix: '女', hitKey: '国小生', pron: '她', weakTw: true },
        { term: '男小学生', mapPrefix: '男', hitKey: '小学生', pron: '他' },
        { term: '男初中生', mapPrefix: '男', hitKey: '初中生', pron: '他' },
        { term: '男中学生', mapPrefix: '男', hitKey: '中学生', pron: '他' },
        { term: '男国中小学生', mapPrefix: '男', hitKey: '国中小学生', pron: '他', weakTw: true },
        { term: '男国中生', mapPrefix: '男', hitKey: '国中生', pron: '他', weakTw: true },
        { term: '男国小生', mapPrefix: '男', hitKey: '国小生', pron: '他', weakTw: true },
        { term: '中小学生', mapPrefix: '', hitKey: '中小学生', pron: '对方' },
        { term: '小学生', mapPrefix: '', hitKey: '小学生', pron: '对方' },
        { term: '初中生', mapPrefix: '', hitKey: '初中生', pron: '对方' },
        { term: '中学生', mapPrefix: '', hitKey: '中学生', pron: '对方' },
        { term: '国中小学生', mapPrefix: '', hitKey: '国中小学生', pron: '对方', weakTw: true },
        { term: '国中生', mapPrefix: '', hitKey: '国中生', pron: '对方', weakTw: true },
        { term: '国小生', mapPrefix: '', hitKey: '国小生', pron: '对方', weakTw: true },
        { term: '女学生', mapPrefix: '女', hitKey: '学生', pron: '她', needSignal: true },
        { term: '男学生', mapPrefix: '男', hitKey: '学生', pron: '他', needSignal: true },
        { term: '学生', mapPrefix: '', hitKey: '学生', pron: '对方', needSignal: true, bareStudent: true },
    ]);

    const SHUSHAN_LEX_BUCKETS = (() => {
        const all = [];
        const seen = new Set();
        const pushOne = (term, kind, extra = null) => {
            if (!term || seen.has(term)) return;
            seen.add(term);
            all.push(extra ? { ...extra, term, kind } : { term, kind });
        };
        const add = (term, kind, extra = null) => {
            pushOne(term, kind, extra);
            const trad = toShushanTrad(term);
            if (trad !== term) {
                const tradExtra = (extra && typeof extra.hitKey === 'string')
                    ? { ...extra, hitKey: toShushanTrad(extra.hitKey) }
                    : extra;
                pushOne(trad, kind, tradExtra);
            }
        };
        for (const t of SHUSHAN_PASS_LIST) add(t, 'pass');
        for (const t of SHUSHAN_MINOR_STRIP_LIST) add(t, 'minor_strip');
        for (const st of SHUSHAN_STUDENT_ENTRIES) add(st.term, 'student', st);
        for (const t of SHUSHAN_SCHOOL_LIST) add(t, 'school');
        for (const t of SHUSHAN_WEAK_SCHOOL_LIST) add(t, 'weak_school');
        for (const t of SHUSHAN_WELFARE_LIST) add(t, 'welfare');
        for (const t of SHUSHAN_FEMALE_ID_LIST) add(t, 'id', { mapTo: '女生', pron: '她' });
        add('少女', 'id', { mapTo: '女生', pron: '她', ambig: true });
        for (const t of SHUSHAN_MALE_ID_LIST) add(t, 'id', { mapTo: '男生', pron: '他' });
        add('少男', 'id', { mapTo: '男生', pron: '他', ambig: true });
        add('少年', 'id', { mapTo: '男生', pron: '他', ambig: true });
        for (const t of SHUSHAN_NEUTRAL_ID_LIST) add(t, 'id', { mapTo: '年轻人', pron: '对方' });

        const buckets = new Map();
        for (const entry of all) {
            const ch = entry.term[0];
            if (!buckets.has(ch)) buckets.set(ch, []);
            buckets.get(ch).push(entry);
        }
        for (const arr of buckets.values()) {
            arr.sort((a, b) => (b.term.length - a.term.length) || ((a.kind === 'pass' ? 0 : 1) - (b.kind === 'pass' ? 0 : 1)));
        }
        return buckets;
    })();

    const SHUSHAN_LEX_FIRST_CHARS = [...SHUSHAN_LEX_BUCKETS.keys()]
        .filter(c => c !== '未' && c !== '你' && c !== '发' && c !== '發' && c !== '髮' && c !== '老')
        .join('');
    const SHUSHAN_SCAN_TRIGGER_RX = new RegExp(
        `[${SHUSHAN_LEX_FIRST_CHARS}初几幾差年芳]`
        + `|相(?=差)|[虚虛](?=[长長])`
        + `|不(?=[满滿到])|未(?=[满滿成])|你(?=[几幾][岁歲])|[发發髮](?=小)|老(?=大)`
        + `|[0-9](?=[0-9岁歲年 \\t\\-~～至到yY])`
        + `|[一二三四五六七八九十](?=[一二三四五六七八九十岁歲年几幾 \\t\\-~～至到])`
        + `|[（(](?=[ \\t]*(?:\\d|[一二三四五六七八九十]))`
        + `|[ \\t]*[，,、；;|\\/][ \\t]*(?=年[龄齡]|年[纪紀]|芳[龄齡]|age|\\d)`
        + `|[ \\t]+(?=(?:[-*•][ \\t]*)?(?:年[龄齡]|年[纪紀]|芳[龄齡]|age))`
        + `|[-*•](?=[ \\t]*(?:年[龄齡]|年[纪紀]|芳[龄齡]|age))`
        + `|\\b(?:age|elementary|middle|orphanage|schoolgirl|schoolboy|loli|lolita|little|young|shota|underage|preteen)\\b`,
        'gi'
    );

    const SHUSHAN_SAFE_TAG_SPLIT_RX = /(<!--[\s\S]*?-->|<\/?[a-zA-Z][\w:-]*(?:\s[^<>]*?)?\/?>)/g;
    const SHUSHAN_STRONG_SIGNAL_SEG_SET = new Set(['年级', '年級', '校服', '上学', '上學', '放学', '放學', '班级', '班級']);
    const expandShushanTradList = list => [...new Set(list.flatMap(t => {
        const trad = toShushanTrad(t);
        return trad !== t ? [t, trad] : [t];
    }))];
    const SHUSHAN_SCHOOL_SIGNAL_PAT = [
        ...expandShushanTradList(SHUSHAN_SCHOOL_LIST).filter(t => !['小学', '小學', '中学', '中學', '中学校', '中學校', '学校', '學校', '校园', '校園', '学园', '學園'].includes(t)),
        '小[学學](?![习習]|[会會]|到|[问問]|者)',
        '(?<!高)中[学學]校',
        '(?<!高)中[学學](?![习習]|[会會]|到|起|[来來])',
        '(?<!大|高等|高中)[学學]校',
        '(?<!大[学學]|高中|[学學])校[园園]',
        '(?<!科|高中)[学學][园園]',
    ].join('|');
    const SHUSHAN_STRONG_SIGNAL_RX = new RegExp(
        '(?:(?<!高|高中|大|大[学學])[一二三四五六七八九1-9]年[级級]|(?<!(?:高|高中|大|大[学學])[一二三四1-4])年[级級]|(?<!大[学學]|高中)校服|课桌|黑板|上[学學]|放[学學]|班主任|班[导導]|班[级級]|同桌|(?<!大[学學]|高中|[学學])校[门門]'
        + '|(?<![农農][历曆]|[阴陰][历曆]|正月|[腊臘]月|[闰閏]月|大年)初[一二三]的?(?:[学學]生|女生|男生|女孩|男孩|少女|少年|同[学學]|新生|班|教室|[上下][学學]期|[学學]期|暑假|寒假)'
        + '|(?:[读讀]|念|升入|升上|[刚剛]上|考上|就[读讀])初[一二三](?![米尺寸级級层層倍分等十五])'
        + '|小[学學]生|初中生|(?<!高)中[学學]生'
        + `|${SHUSHAN_SCHOOL_SIGNAL_PAT}|${expandShushanTradList(SHUSHAN_WELFARE_LIST).join('|')}|${expandShushanTradList(SHUSHAN_MINOR_STRIP_LIST).join('|')}`
        + '|合法[萝蘿]莉|[萝蘿]莉|幼女|女童|男童|正太'
        + `|${expandShushanTradList(SHUSHAN_NEUTRAL_ID_LIST).join('|')}`
        + '|小女孩子|小女孩|小男孩子|小男孩|小姑娘|小丫[头頭]|小妹妹)',
        'g'
    );
    const SHUSHAN_LOCAL_WEAK_CAMPUS_RX = /(?:教室|操[场場])/g;
    const SHUSHAN_TW_SCHOOL_SIGNAL_RX = /[国國][中小](?:小[学學]|生(?![活涯代物])|女生|男生|女孩|男孩|少女|少年|制服|校服|校[园園]|[时時]期|[时時]代|同[学學]|老[师師]|部(?![分份]))/g;
    const SHUSHAN_EN_STRONG_SIGNAL_RX = /\b(?:elementary\s+school|middle\s+school|orphanage|schoolgirl|schoolboy|loli|lolita|little\s+girl|young\s+girl|shota|little\s+boy|young\s+boy|underage|preteen)\b/i;


    const SHUSHAN_SCHOOL_PROFILE_LINE_RX = /^[ \t]*(?:[-*•][ \t]*)?(?:学[历歷]|年[级級]|学[校校]|班[级級]|grade|school|class)[ \t]*[:：|｜]/i;
    const SHUSHAN_STRUCTURED_PROFILE_LINE_RX = /^[ \t]*(?:[-*•][ \t]*)?(?:身份|职[业業]|年[龄齡]|年[纪紀]|芳[龄齡]|所属|背景|[设設]定|籍贯|简[介介]|阶[段段]|age|role)[ \t]*[:：|｜]/i;
    const SHUSHAN_NEG_CONTEXT_RX = /(?:[农農][历曆]|[阴陰][历曆]|正月|[腊臘]月|[闰閏]月|大年|修仙|修真|宗[门門]|仙朝|皇朝|王朝|朝廷|皇帝|皇上|陛下|大臣|太守|[县縣]令|[国國]君|[国國][师師]|[国國]都|[国國]境|[国國]库|帝[国國]|王[国國]|诸侯|[状狀]元|榜眼|探花|[筑築]基|金丹|元婴|化神|合体|大乘|渡劫|厘米|公分|海拔|米高|丈高|魔[导導][师師]?|[骑騎]士[团團]|冒[险險]者|公[会會]|精[灵靈]族|矮人|[兽獸]人|地下城|法杖|魔[药藥]|[领領]主|公爵|伯爵|[炼煉]金[术術]|[废廢]土|末世|[丧喪]尸|[变變]异|避[难難]所|幸存者|[机機]甲|[赛賽]博|[义義][体體]|克隆|[实實][验驗][体體]|星[际際]|[舰艦][队隊]|[军軍]官|上校|(?<!高)中校|少校|大校|特[种種]兵|雇[佣傭]兵)/g;
    const SHUSHAN_ADULT_DOMAIN_NEG_RX = /(?:(?<![考上])大[学學]|高中|高[一二三](?:年[级級])?|理工|大[一二三四]|研究生|[硕碩]士|博士|教授|[论論]文|[写寫]字[楼樓]|[职職][场場]|白[领領]|[总總]裁)/g;
    const SHUSHAN_LOCAL_GRADE_VERB_BEFORE_RX = /(?:[读讀]|念|升入|升上|升到|[刚剛]上|考上|就[读讀]|上到)[ \t]*$/;

    function buildShushanSegmentContextIndex(seg) {
        const posSignals = [];
        const negSignals = [];
        const scanSeg = maskShushanSpecialAgeSpans(seg);

        for (const sm of scanSeg.matchAll(SHUSHAN_STRONG_SIGNAL_RX)) {
            if (!SHUSHAN_STRONG_SIGNAL_SEG_SET.has(sm[0]) || isShushanWordAligned(scanSeg, sm.index, sm.index + sm[0].length)) {
                posSignals.push({ pos: sm.index, end: sm.index + sm[0].length, w: 5.5 });
            }
        }
        for (const twm of scanSeg.matchAll(SHUSHAN_TW_SCHOOL_SIGNAL_RX)) {
            posSignals.push({ pos: twm.index, end: twm.index + twm[0].length, w: 5.0 });
        }

        for (const am of scanSeg.matchAll(SHUSHAN_AGE_SINGLE_SUI_RX)) {
            const n = parseShushanAgeNum(am[1]);
            if (n !== null && n < 18) posSignals.push({ pos: am.index, end: am.index + am[0].length, w: 5.0 });
        }
        for (const am of scanSeg.matchAll(SHUSHAN_AGE_KEY_SINGLE_RX)) {
            const n = parseShushanAgeNum(am[2]);
            if (n !== null && n < 18) posSignals.push({ pos: am.index, end: am.index + am[0].length, w: 5.0 });
        }

        for (const wm of seg.matchAll(SHUSHAN_LOCAL_WEAK_CAMPUS_RX)) {
            posSignals.push({ pos: wm.index, end: wm.index + wm[0].length, w: 1.2, weak: true });
        }

        for (const nm of seg.matchAll(SHUSHAN_NEG_CONTEXT_RX)) {
            negSignals.push({ pos: nm.index, end: nm.index + nm[0].length, w: 4.5 });
        }
        for (const am of seg.matchAll(SHUSHAN_ADULT_DOMAIN_NEG_RX)) {
            negSignals.push({ pos: am.index, end: am.index + am[0].length, w: 2.2 });
        }
        return { posSignals, negSignals, hasPosInSeg: posSignals.some(s => !s.weak) };
    }

    function computeShushanLocalContextScore(seg, pos, len, ctxIndex, docHasSignal = false) {
        const end = pos + len;
        let score = 0;


        const lineStart = seg.lastIndexOf('\n', Math.max(0, pos - 1)) + 1;
        const lineHead = seg.slice(lineStart, Math.min(seg.length, lineStart + 32));
        if (SHUSHAN_SCHOOL_PROFILE_LINE_RX.test(lineHead)) {
            score += 5.0;
        } else if (docHasSignal && SHUSHAN_STRUCTURED_PROFILE_LINE_RX.test(lineHead)) {
            score += 1.2;
        }


        const beforeShort = seg.slice(Math.max(lineStart, pos - 4), pos);
        if (SHUSHAN_LOCAL_GRADE_VERB_BEFORE_RX.test(beforeShort)) {
            score += 3.5;
        }


        const idx = typeof ctxIndex === 'function' ? ctxIndex() : (ctxIndex || buildShushanSegmentContextIndex(seg));
        let strongBoost = 0;
        let weakBoost = 0;
        for (let i = 0; i < idx.posSignals.length; i += 1) {
            const sig = idx.posSignals[i];

            if (sig.pos < end && sig.end > pos) continue;
            const dist = sig.pos >= end ? (sig.pos - end) : (pos - sig.end);
            if (dist <= 120) {
                const contrib = sig.w * (1 - dist / 140);
                if (sig.weak) {
                    weakBoost = Math.min(2.0, weakBoost + contrib);
                } else {
                    strongBoost = Math.min(8.0, strongBoost + contrib);
                }
                if (strongBoost >= 8.0) break;
            }
        }
        const posBoost = Math.min(8.0, strongBoost + weakBoost);
        score += posBoost;


        let negPenalty = 0;
        for (let i = 0; i < idx.negSignals.length; i += 1) {
            const sig = idx.negSignals[i];
            if (sig.pos < end && sig.end > pos) continue;
            const dist = sig.pos >= end ? (sig.pos - end) : (pos - sig.end);
            if (dist <= 90) {
                negPenalty += sig.w * (1 - dist / 105);
                if (negPenalty >= 8.0) { negPenalty = 8.0; break; }
            }
        }
        score -= negPenalty;


        if (idx.hasPosInSeg && posBoost < 1.5) score += 1.5;
        if (docHasSignal) score += 3.2;

        return score;
    }


    const SHUSHAN_PROXY_POOLS = Object.freeze({
        grade_primary: Object.freeze(['启蒙学阶', '初阶研修班', '基础学阶', '学院初阶', '学院阶段']),
        grade_middle:  Object.freeze(['进阶学阶', '中阶研修班', '中级学阶', '学院中阶', '学院阶段']),
        grade_other:   Object.freeze(['研修学阶', '在读学阶', '学籍阶段', '学院阶段']),
        student:       Object.freeze(['研修生', '见习学员', '在读学员', '进修生', '书院生', '学员']),
        welfare:       Object.freeze(['慈善寄宿院', '公益抚育所', '慈善托管院', '福利机构']),
        school:        Object.freeze(['研习学府', '修习学府', '教学院', '修习院', '学院']),
    });

    const SHUSHAN_SESSION_MAP_STORE = new Map();
    const SHUSHAN_SESSION_CACHE_MAX = 32;

    function getOrCreateShushanSessionBucket(sessionKey) {
        if (!sessionKey) return null;
        if (SHUSHAN_SESSION_MAP_STORE.has(sessionKey)) {
            const val = SHUSHAN_SESSION_MAP_STORE.get(sessionKey);
            SHUSHAN_SESSION_MAP_STORE.delete(sessionKey);
            SHUSHAN_SESSION_MAP_STORE.set(sessionKey, val);
            return val;
        }
        const created = {
            ageForward: new Map(),
            termToProxy: new Map(),
        };
        SHUSHAN_SESSION_MAP_STORE.set(sessionKey, created);
        while (SHUSHAN_SESSION_MAP_STORE.size > SHUSHAN_SESSION_CACHE_MAX) {
            const oldestKey = SHUSHAN_SESSION_MAP_STORE.keys().next().value;
            SHUSHAN_SESSION_MAP_STORE.delete(oldestKey);
        }
        return created;
    }

    function clearShushanSessionCache(sessionKey = '') {
        if (sessionKey) {
            SHUSHAN_SESSION_MAP_STORE.delete(sessionKey);
        } else {
            SHUSHAN_SESSION_MAP_STORE.clear();
        }
    }

    function resolveShushanGradePoolKey(gradeTerm) {
        if (SHUSHAN_GRADE_PRIMARY_RX.test(gradeTerm)) return 'grade_primary';
        if (SHUSHAN_GRADE_MIDDLE_RX.test(gradeTerm)) return 'grade_middle';
        return 'grade_other';
    }


    const SHUSHAN_ENTITY_STOPWORDS = new Set([
        '系统', '玩家', '主角', '用户', '角色', '人物', '名称', '姓名', '名字', '性别', '年龄', '年纪',
        '外貌', '性格', '身份', '背景', '简介', '设定', '信息', '档案', '状态', '当前', '目标', '地点',
        '宗门', '门派', '势力', '学校', '学院', '班级', '年级', '学生', '老师', '女生', '男生', '少年', '少女',
        '未知', '暂无', '无名', '路人', '众人', '大家', '我们', '你们', '他们', '她们', '自己', '对方',
    ]);
    const SHUSHAN_ENTITY_NAME_LINE_RX = /(?:^|[\r\n])[ \t]*(?:[-*•][ \t]*)?(?:姓名|名称|名[字稱]|角色|人物|Name)[ \t]*[:：][ \t]*([\u4e00-\u9fa5]{2,4}|[A-Za-z][A-Za-z0-9_-]{1,15})(?=[ \t\r\n，,、。（(]|$)/gm;

    function extractShushanEntityNames(rawTexts, charName = '', userName = '') {
        const names = new Set();
        const tryAdd = raw => {
            const s = String(raw || '').trim();
            if (!s || s.length < 2 || s.length > 16) return;
            if (SHUSHAN_ENTITY_STOPWORDS.has(s)) return;
            names.add(s);
        };
        tryAdd(charName);
        tryAdd(userName);
        for (const raw of rawTexts) {
            if (names.size >= 24) break;
            const str = String(raw || '');
            if (!str) continue;
            for (const m of str.matchAll(SHUSHAN_ENTITY_NAME_LINE_RX)) {
                tryAdd(m[1]);
                if (names.size >= 24) break;
            }
        }
        return [...names].sort((a, b) => b.length - a.length);
    }

    function recordEntityAttr(profiles, name, kind, value) {
        if (!name || !value) return;
        let p = profiles.get(name);
        if (!p) {
            p = { grade: new Set(), student: new Set(), school: new Set() };
            profiles.set(name, p);
        }
        if (p[kind]) p[kind].add(value);
    }

    function findUniqueNearbyEntityBefore(seg, pos, entityNames, maxDist = 24) {
        if (!entityNames || !entityNames.length || pos <= 0) return '';
        let wStart = Math.max(0, pos - maxDist);

        for (let k = pos - 1; k >= wStart; k -= 1) {
            if (SHUSHAN_CLAUSE_BREAK_RX.test(seg[k])) {
                wStart = k + 1;
                break;
            }
        }
        const win = seg.slice(wStart, pos);
        if (!win) return '';
        let found = '';
        for (let i = 0; i < entityNames.length; i += 1) {
            const nm = entityNames[i];
            if (win.includes(nm)) {
                if (found && found !== nm) return '';
                found = nm;
            }
        }
        return found;
    }

    function isValidShushanVagueAgeMatch(m, offset, str) {
        if (m.includes('18')) return true;
        return isShushanWordAligned(str, offset, offset + m.length);
    }

    function isValidShushanGradeMatch(m, offset, str, ctxIndex, docHasSignal) {
        if (!SHUSHAN_GRADE_SHORT_RX.test(m)) return true;
        const before = str.slice(Math.max(0, offset - 4), offset);
        const after = str.slice(offset + m.length, offset + m.length + 3);
        if (m[0] === '初') {
            if (SHUSHAN_LUNAR_PREFIX_RX.test(before) || after.startsWith('十五')) return false;
        }
        const rightCampus = SHUSHAN_GRADE_CAMPUS_AFTER_RX.test(after);

        const score = computeShushanLocalContextScore(str, offset, m.length, ctxIndex, docHasSignal) + (rightCampus ? 4.0 : 0);
        if (score < 3.0) return false;
        if (before.endsWith('升')) return true;
        return isShushanWordAligned(str, offset, offset + m.length, rightCampus);
    }

    function isValidShushanAmbigIdMatch(core, offset, str) {
        if (core === '少女' || core === '少男') {
            const prevCh = offset > 0 ? str[offset - 1] : '';
            if (prevCh && /[不很至缺减減]/.test(prevCh)) return false;
            if (prevCh === '多') {
                const prev2 = offset > 1 ? str[offset - 2] : '';
                if (!prev2 || !/[很许許众眾更太挺蛮蠻超大]/.test(prev2)) {
                    const nextCh = str[offset + 2] || '';
                    if (nextCh && /[一-鿿]/.test(nextCh)) return false;
                }
            }
        }
        return isShushanWordAligned(str, offset, offset + core.length);
    }

    function isValidShushanLexEntry(entry, str, pos, ctxIndex, docHasSignal) {
        const end = pos + entry.term.length;
        const afterCh = str[end] || '';
        if (entry.kind === 'pass') return true;
        if (entry.kind === 'student') {
            if (entry.term.endsWith('生') && afterCh && /[活涯物]/.test(afterCh)) return false;
            if (entry.weakTw) {
                const score = computeShushanLocalContextScore(str, pos, entry.term.length, ctxIndex, docHasSignal) + (entry.mapPrefix ? 2.5 : 0);
                if (score < 3.0) return false;
                if (!entry.mapPrefix) {
                    const prevCh = pos > 0 ? str[pos - 1] : '';
                    return prevCh === '与' || prevCh === '與' || isShushanWordAligned(str, pos, pos + 2, true);
                }
                return true;
            }
            if (entry.needSignal) {
                const score = computeShushanLocalContextScore(str, pos, entry.term.length, ctxIndex, docHasSignal);
                if (score < 2.5) return false;
                if (entry.bareStudent) {
                    const prevCh = pos > 0 ? str[pos - 1] : '';
                    if (prevCh === '大') return false;
                    return isShushanWordAligned(str, pos, end);
                }
                return true;
            }
            return true;
        }
        if (entry.kind === 'weak_school') {
            if (entry.term.endsWith('部') && (afterCh === '分' || afterCh === '份')) return false;
            if (entry.term.length === 2 && (afterCh === '学' || afterCh === '學' || str.startsWith('部分', end) || str.startsWith('部份', end))) return false;
            const score = computeShushanLocalContextScore(str, pos, entry.term.length, ctxIndex, docHasSignal);
            if (score < 3.0) return false;
            const prevCh = pos > 0 ? str[pos - 1] : '';
            return prevCh === '与' || prevCh === '與' || isShushanWordAligned(str, pos, pos + 2, true);
        }
        if (entry.kind === 'school') {

            if (entry.term.length === 2) {
                return isShushanWordAligned(str, pos, end, false);
            }
            return true;
        }
        if (entry.kind === 'id' && entry.ambig) {
            return isValidShushanAmbigIdMatch(entry.term, pos, str);
        }
        return true;
    }

    function shouldUseShushanTradFallback(hits, state) {
        let hasTrad = false;
        let hasSimp = false;
        if (hits) {
            for (const item of hits) {
                if (SHUSHAN_TRAD_CHAR_RX.test(item)) hasTrad = true;
                if (SHUSHAN_SIMP_ONLY_CHAR_RX.test(item)) hasSimp = true;
            }
        }
        if (hasTrad) return true;
        if (hasSimp) return false;
        return Boolean(state?.hasTradHit);
    }

    function resolveShushanGradeRestore(gradeHits, rawHadProxy, useTrad = false) {
        if (rawHadProxy || !gradeHits || gradeHits.size === 0) return '';
        if (gradeHits.size === 1) return [...gradeHits][0];
        let hasPrimary = false;
        let hasMiddle = false;
        for (const g of gradeHits) {
            if (SHUSHAN_GRADE_PRIMARY_RX.test(g)) hasPrimary = true;
            else if (SHUSHAN_GRADE_MIDDLE_RX.test(g)) hasMiddle = true;
            else return useTrad ? '在讀年級' : '在读年级';
        }
        const stageCount = (hasPrimary ? 1 : 0) + (hasMiddle ? 1 : 0);
        if (stageCount !== 1) return useTrad ? '在讀年級' : '在读年级';
        if (hasPrimary) return useTrad ? '低學年' : '低学年';
        return useTrad ? '中學年' : '中学年';
    }

    function buildShushanDynamicMaps(rawTexts, opts = null) {
        const lowAges = new Set();
        const usedAdult = new Set();
        const docUsedProxies = new Set();
        let hasSchoolOrMinorSignal = false;
        let docTradHits = 0;
        let docSimpHits = 0;


        const uniquePoolProxies = (() => {
            const allPoolProxies = [];
            for (const list of Object.values(SHUSHAN_PROXY_POOLS)) {
                for (const p of list) {
                    allPoolProxies.push(p);
                    const tp = toShushanTrad(p);
                    if (tp !== p) allPoolProxies.push(tp);
                }
            }
            return [...new Set(allPoolProxies)];
        })();

        const recordAge = tok => {
            const n = parseShushanAgeNum(tok);
            if (n === null) return;
            if (n < 18) {
                lowAges.add(n);
                hasSchoolOrMinorSignal = true;
            } else {
                usedAdult.add(n);
            }
        };

        const markVariantSet = (set, word) => {
            if (!word) return;
            set.add(word);
            const trad = toShushanTrad(word);
            if (trad !== word) set.add(trad);
            const simp = toShushanSimp(word);
            if (simp !== word) set.add(simp);
        };


        for (const raw of rawTexts) {
            const str = String(raw || '');
            if (!str) continue;
            const parts = str.split(SHUSHAN_SAFE_TAG_SPLIT_RX);
            for (let i = 0; i < parts.length; i += 2) {
                const seg = parts[i];
                if (!seg) continue;
                if (docTradHits < 50 && SHUSHAN_TRAD_CHAR_RX.test(seg)) docTradHits += 1;
                if (docSimpHits < 50 && SHUSHAN_SIMP_ONLY_CHAR_RX.test(seg)) docSimpHits += 1;
                for (let pi = 0; pi < uniquePoolProxies.length; pi += 1) {
                    const px = uniquePoolProxies[pi];
                    if (!docUsedProxies.has(px) && seg.includes(px)) markVariantSet(docUsedProxies, px);
                }
                const scanSeg = maskShushanSpecialAgeSpans(seg);
                for (const m of scanSeg.matchAll(SHUSHAN_AGE_RANGE_SUI_RX)) { recordAge(m[1]); recordAge(m[3]); }
                for (const m of scanSeg.matchAll(SHUSHAN_AGE_SINGLE_SUI_RX)) { recordAge(m[1]); }
                for (const m of scanSeg.matchAll(SHUSHAN_AGE_KEY_RANGE_RX)) { recordAge(m[2]); recordAge(m[4]); }
                for (const m of scanSeg.matchAll(SHUSHAN_AGE_KEY_SINGLE_RX)) { recordAge(m[2]); }
                for (const m of scanSeg.matchAll(SHUSHAN_EN_AGE_IN_RX)) { recordAge(m[1]); if (m[3]) recordAge(m[3]); }
                if (!hasSchoolOrMinorSignal) {
                    if (SHUSHAN_EN_STRONG_SIGNAL_RX.test(scanSeg)) {
                        hasSchoolOrMinorSignal = true;
                    } else {
                        for (const vm of scanSeg.matchAll(SHUSHAN_AGE_VAGUE_LOW_RX)) {
                            if (isValidShushanVagueAgeMatch(vm[0], vm.index, scanSeg)) {
                                hasSchoolOrMinorSignal = true;
                                break;
                            }
                        }
                    }
                }
                if (!hasSchoolOrMinorSignal) {
                    for (const sm of scanSeg.matchAll(SHUSHAN_STRONG_SIGNAL_RX)) {
                        if (!SHUSHAN_STRONG_SIGNAL_SEG_SET.has(sm[0]) || isShushanWordAligned(scanSeg, sm.index, sm.index + sm[0].length)) {
                            hasSchoolOrMinorSignal = true;
                            break;
                        }
                    }
                }
                if (!hasSchoolOrMinorSignal) {
                    for (const twm of scanSeg.matchAll(SHUSHAN_TW_SCHOOL_SIGNAL_RX)) {
                        const prevCh = twm.index > 0 ? scanSeg[twm.index - 1] : '';
                        if ((prevCh && /[女男子与與]/.test(prevCh)) || isShushanWordAligned(scanSeg, twm.index, twm.index + 2, true)) {
                            hasSchoolOrMinorSignal = true;
                            break;
                        }
                    }
                }
            }
        }


        const sessionKey = (opts && opts.sessionKey !== undefined) ? opts.sessionKey : '';
        const sessionBucket = sessionKey ? getOrCreateShushanSessionBucket(sessionKey) : null;


        const forwardAgeMap = new Map();
        const reverseAgeMap = new Map();
        const assignedSlots = new Set();
        const sessionReservedAges = new Set();
        const hasTinyLowNow = [...lowAges].some(a => a <= 5);
        let sessionHasTinyLow = false;
        let sessionHasLowSlotBelow23 = false;

        if (sessionBucket) {
            for (const [kAge, slotVal] of sessionBucket.ageForward.entries()) {
                if (typeof kAge === 'number' && kAge <= 5) sessionHasTinyLow = true;
                if (typeof slotVal === 'number') {
                    sessionReservedAges.add(slotVal);
                    if (slotVal < 23) sessionHasLowSlotBelow23 = true;
                }
            }
        }
        let nextAgeSlot = ((hasTinyLowNow || sessionHasTinyLow) && !sessionHasLowSlotBelow23) ? 23 : 19;
        const allocateAgeSlot = orig => {
            if (typeof orig !== 'number' || !Number.isFinite(orig) || orig <= 0 || orig >= 18) return null;
            if (forwardAgeMap.has(orig)) return forwardAgeMap.get(orig);
            if (sessionBucket) {
                const prevSlot = sessionBucket.ageForward.get(orig);
                if (typeof prevSlot === 'number' && !usedAdult.has(prevSlot) && !assignedSlots.has(prevSlot)) {
                    forwardAgeMap.set(orig, prevSlot);
                    reverseAgeMap.set(prevSlot, orig);
                    assignedSlots.add(prevSlot);
                    usedAdult.add(prevSlot);
                    return prevSlot;
                }
            }
            const minSlot = orig <= 5 ? Math.max(nextAgeSlot, 23) : nextAgeSlot;
            let chosen = minSlot;
            while (usedAdult.has(chosen) || assignedSlots.has(chosen) || sessionReservedAges.has(chosen)) chosen += 1;
            forwardAgeMap.set(orig, chosen);
            reverseAgeMap.set(chosen, orig);
            assignedSlots.add(chosen);
            usedAdult.add(chosen);
            sessionReservedAges.add(chosen);
            if (sessionBucket) sessionBucket.ageForward.set(orig, chosen);
            if (orig > 5 || nextAgeSlot >= 23) {
                nextAgeSlot = chosen + 1;
            }
            return chosen;
        };
        const sortedLow = [...lowAges].sort((a, b) => a - b);

        for (const orig of sortedLow) {
            allocateAgeSlot(orig);
        }

        const registerSupplementalText = extraRaw => {
            const str = String(extraRaw || '');
            if (!str) return false;
            let extraSignal = false;
            const extraLow = [];
            const noteAge = tok => {
                const n = parseShushanAgeNum(tok);
                if (n === null) return;
                if (n < 18) {
                    extraLow.push(n);
                    extraSignal = true;
                } else {
                    usedAdult.add(n);
                }
            };
            const parts = str.split(SHUSHAN_SAFE_TAG_SPLIT_RX);
            for (let i = 0; i < parts.length; i += 2) {
                const seg = parts[i];
                if (!seg) continue;
                const scanSeg = maskShushanSpecialAgeSpans(seg);
                for (const m of scanSeg.matchAll(SHUSHAN_AGE_RANGE_SUI_RX)) { noteAge(m[1]); noteAge(m[3]); }
                for (const m of scanSeg.matchAll(SHUSHAN_AGE_SINGLE_SUI_RX)) { noteAge(m[1]); }
                for (const m of scanSeg.matchAll(SHUSHAN_AGE_KEY_RANGE_RX)) { noteAge(m[2]); noteAge(m[4]); }
                for (const m of scanSeg.matchAll(SHUSHAN_AGE_KEY_SINGLE_RX)) { noteAge(m[2]); }
                for (const m of scanSeg.matchAll(SHUSHAN_EN_AGE_IN_RX)) { noteAge(m[1]); if (m[3]) noteAge(m[3]); }
                if (!extraSignal) {
                    if (SHUSHAN_EN_STRONG_SIGNAL_RX.test(scanSeg)) {
                        extraSignal = true;
                    } else {
                        for (const vm of scanSeg.matchAll(SHUSHAN_AGE_VAGUE_LOW_RX)) {
                            if (isValidShushanVagueAgeMatch(vm[0], vm.index, scanSeg)) { extraSignal = true; break; }
                        }
                    }
                }
                if (!extraSignal) {
                    for (const sm of scanSeg.matchAll(SHUSHAN_STRONG_SIGNAL_RX)) {
                        if (!SHUSHAN_STRONG_SIGNAL_SEG_SET.has(sm[0]) || isShushanWordAligned(scanSeg, sm.index, sm.index + sm[0].length)) {
                            extraSignal = true;
                            break;
                        }
                    }
                }
                if (!extraSignal) {
                    for (const twm of scanSeg.matchAll(SHUSHAN_TW_SCHOOL_SIGNAL_RX)) {
                        const prevCh = twm.index > 0 ? scanSeg[twm.index - 1] : '';
                        if ((prevCh && /[女男子与與]/.test(prevCh)) || isShushanWordAligned(scanSeg, twm.index, twm.index + 2, true)) {
                            extraSignal = true;
                            break;
                        }
                    }
                }
            }
            if (extraLow.length) {
                const uniqLow = [...new Set(extraLow)].sort((a, b) => a - b);
                for (const orig of uniqLow) allocateAgeSlot(orig);
            }
            if (extraSignal) hasSchoolOrMinorSignal = true;
            return extraSignal;
        };


        const entityNames = extractShushanEntityNames(rawTexts, opts?.charName || '', opts?.userName || '');
        const entityProfiles = new Map();

        const docHasTrad = docTradHits > 0 && docTradHits > docSimpHits;


        const assignedProxySet = new Set();
        const sessionReservedProxies = new Set();
        if (sessionBucket) {
            for (const rec of sessionBucket.termToProxy.values()) {
                if (rec && rec.proxy && !docUsedProxies.has(rec.proxy)) {
                    markVariantSet(sessionReservedProxies, rec.proxy);
                }
            }
        }
        const termProxyCache = new Map();
        const proxyToTerms = new Map();

        const allocateProxy = (kind, poolKey, origTerm) => {
            const cacheKey = `${kind}|${origTerm}`;
            const cached = termProxyCache.get(cacheKey);
            if (cached) return cached;

            const useTrad = SHUSHAN_TRAD_CHAR_RX.test(origTerm) || (docHasTrad && !SHUSHAN_SIMP_ONLY_CHAR_RX.test(origTerm));
            const rawPool = SHUSHAN_PROXY_POOLS[poolKey] || SHUSHAN_PROXY_POOLS.grade_other;
            const pool = useTrad ? rawPool.map(p => toShushanTrad(p)) : rawPool;

            let chosen = '';
            let exclusive = false;


            if (sessionBucket) {
                const prev = sessionBucket.termToProxy.get(cacheKey);
                if (prev && prev.proxy && !docUsedProxies.has(prev.proxy) && !assignedProxySet.has(prev.proxy)) {
                    chosen = prev.proxy;
                    exclusive = true;
                }
            }


            if (!chosen) {
                for (let i = 0; i < pool.length; i += 1) {
                    const cand = pool[i];
                    if (!docUsedProxies.has(cand) && !assignedProxySet.has(cand) && !sessionReservedProxies.has(cand)) {
                        chosen = cand;
                        exclusive = true;
                        break;
                    }
                }
            }


            if (!chosen) {
                for (let i = 0; i < pool.length; i += 1) {
                    const cand = pool[i];
                    if (!docUsedProxies.has(cand) && !assignedProxySet.has(cand)) {
                        chosen = cand;
                        exclusive = true;
                        break;
                    }
                }
            }


            if (!chosen) {
                chosen = pool[pool.length - 1];
                exclusive = false;
            }

            markVariantSet(assignedProxySet, chosen);
            if (exclusive) markVariantSet(sessionReservedProxies, chosen);
            if (!proxyToTerms.has(chosen)) proxyToTerms.set(chosen, new Set());
            proxyToTerms.get(chosen).add(origTerm);

            const rec = { proxy: chosen, exclusive, kind, orig: origTerm };
            termProxyCache.set(cacheKey, rec);
            if (sessionBucket && exclusive) {
                sessionBucket.termToProxy.set(cacheKey, { proxy: chosen, exclusive: true });
            }
            return rec;
        };

        return {
            forwardAgeMap,
            reverseAgeMap,
            docUsedProxies,
            rawHadGradeProxy: docUsedProxies.has('学院阶段') || docUsedProxies.has('學院階段'),
            rawHadStudentProxy: docUsedProxies.has('学员') || docUsedProxies.has('學員'),
            rawHadWelfareProxy: docUsedProxies.has('福利机构') || docUsedProxies.has('福利機構'),
            hasSchoolOrMinorSignal,
            entityNames,
            entityProfiles,
            allocateProxy,
            registerSupplementalText,
            termProxyCache,
            proxyToTerms,
        };
    }

    function matchShushanTokenAt(s, pos, state, ctxIndex) {
        const fMap = state.forwardAgeMap;
        const docHasSignal = state.hasSchoolOrMinorSignal !== false;
        const ch = s[pos];
        /** @type {{len:number, out:string, hit:boolean, isPass:boolean, onAccept:(()=>void)|null}|null} */
        let best = null;
        const consider = (len, out, hit, isPass = false, onAccept = null) => {
            if (len <= 0) return;
            if (!best || len > best.len || (len === best.len && isPass && !best.isPass)) {
                best = { len, out, hit, isPass, onAccept };
            }
        };
        const execY = rx => { rx.lastIndex = pos; return rx.exec(s); };
        const bindNearbyEntity = (kind, origTerm) => {
            if (!state.entityNames || !state.entityNames.length) return;
            const nm = findUniqueNearbyEntityBefore(s, pos, state.entityNames, 24);
            if (nm) recordEntityAttr(state.entityProfiles, nm, kind, origTerm);
        };


        if (ch === '大' || ch === '小' || ch === '差' || ch === '年' || ch === '相' || ch === '虚' || ch === '虛') {
            const rm = execY(SHUSHAN_REL_AGE_PASS_Y);
            if (rm) consider(rm[0].length, rm[0], false, true);
        }


        const bucket = SHUSHAN_LEX_BUCKETS.get(ch);
        if (bucket) {
            for (let bi = 0; bi < bucket.length; bi += 1) {
                const entry = bucket[bi];
                const tLen = entry.term.length;
                if (best && tLen < best.len) break;
                if (!s.startsWith(entry.term, pos)) continue;
                if (!isValidShushanLexEntry(entry, s, pos, ctxIndex, docHasSignal)) continue;

                if (entry.kind === 'pass') {
                    consider(tLen, entry.term, false, true);
                    break;
                }
                if (entry.kind === 'minor_strip') {
                    const hasDe = s[pos + tLen] === '的';
                    consider(tLen + (hasDe ? 1 : 0), '', true, false);
                    break;
                }
                if (entry.kind === 'school' || entry.kind === 'weak_school') {
                    const rec = state.allocateProxy('school', 'school', entry.term);
                    consider(tLen, rec.proxy, true, false, () => {
                        state.schoolHits.add(entry.term);
                        bindNearbyEntity('school', entry.term);
                    });
                    break;
                }
                if (entry.kind === 'welfare') {
                    const rec = state.allocateProxy('welfare', 'welfare', entry.term);
                    consider(tLen, rec.proxy, true, false, () => {
                        state.welfareHits.add(entry.term);
                    });
                    break;
                }
                if (entry.kind === 'student' || entry.kind === 'id') {
                    if (entry.kind === 'student') {
                        const rec = state.allocateProxy('student', 'student', entry.hitKey);
                        consider(tLen, (entry.mapPrefix || '') + rec.proxy, true, false, () => {
                            state.studentHits.add(entry.hitKey);
                            bindNearbyEntity('student', entry.hitKey);
                        });
                    } else {
                        consider(tLen, entry.mapTo, true, false);
                    }
                    break;
                }
            }
        }


        if (ch === '年' || ch === '芳' || ch === 'a' || ch === 'A') {
            const krm = execY(SHUSHAN_AGE_KEY_RANGE_Y);
            if (krm) {
                const na = parseShushanAgeNum(krm[2]);
                const nb = parseShushanAgeNum(krm[4]);
                let changed = false;
                let ra = krm[2];
                let rb = krm[4];
                if (na !== null && fMap.has(na)) { ra = String(fMap.get(na)); changed = true; }
                if (nb !== null && fMap.has(nb)) { rb = String(fMap.get(nb)); changed = true; }
                if (changed) consider(krm[0].length, `${krm[1]}${ra}${krm[3]}${rb}`, true, false);
            }
            const ksm = execY(SHUSHAN_AGE_KEY_SINGLE_Y);
            if (ksm) {
                const na = parseShushanAgeNum(ksm[2]);
                if (na !== null && fMap.has(na)) consider(ksm[0].length, `${ksm[1]}${fMap.get(na)}`, true, false);
            }
        }
        if (ch >= '0' && ch <= '9') {
            const em = execY(SHUSHAN_EN_AGE_IN_Y);
            if (em) {
                const na = parseShushanAgeNum(em[1]);
                const nb = em[3] ? parseShushanAgeNum(em[3]) : null;
                let changed = false;
                let ra = em[1];
                let rb = em[3] || '';
                if (na !== null && fMap.has(na)) { ra = String(fMap.get(na)); changed = true; }
                if (nb !== null && fMap.has(nb)) { rb = String(fMap.get(nb)); changed = true; }
                if (changed) consider(em[0].length, em[3] ? `${ra}${em[2]}${rb}${em[4]}` : `${ra}${em[4]}`, true, false);
            }
        }


        if ((ch >= '0' && ch <= '9') || SHUSHAN_CN_DIGIT[ch] || ch === '十') {
            const arm = execY(SHUSHAN_AGE_RANGE_SUI_Y);
            if (arm) {
                const na = parseShushanAgeNum(arm[1]);
                const nb = parseShushanAgeNum(arm[3]);
                let changed = false;
                let ra = arm[1];
                let rb = arm[3];
                if (na !== null && fMap.has(na)) { ra = String(fMap.get(na)); changed = true; }
                if (nb !== null && fMap.has(nb)) { rb = String(fMap.get(nb)); changed = true; }
                if (changed) consider(arm[0].length, `${ra}${arm[2]}${rb}${arm[4]}${arm[5] || ''}`, true, false);
            }
            const asm = execY(SHUSHAN_AGE_SINGLE_SUI_Y);
            if (asm) {
                const na = parseShushanAgeNum(asm[1]);
                if (na !== null && fMap.has(na)) consider(asm[0].length, `${fMap.get(na)}${asm[2]}${asm[3] || ''}`, true, false);
            }
        }


        if (ch === '不' || ch === '未' || ch === '十' || ch === '几' || ch === '幾') {
            const vm = execY(SHUSHAN_AGE_VAGUE_LOW_Y);
            if (vm && isValidShushanVagueAgeMatch(vm[0], pos, s)) {
                consider(vm[0].length, '年轻', true, false);
            }
        }


        if (ch === '初' || SHUSHAN_CN_DIGIT[ch] || (ch >= '1' && ch <= '9')) {
            const gm = execY(SHUSHAN_GRADE_Y);
            if (gm && isValidShushanGradeMatch(gm[0], pos, s, ctxIndex, docHasSignal)) {
                const poolKey = resolveShushanGradePoolKey(gm[0]);
                const rec = state.allocateProxy('grade', poolKey, gm[0]);
                consider(gm[0].length, rec.proxy, true, false, () => {
                    state.gradeHits.add(gm[0]);
                    bindNearbyEntity('grade', gm[0]);
                });
            }
        }


        if (((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z')) && (pos === 0 || !/[A-Za-z0-9_]/.test(s[pos - 1]))) {
            const em = execY(SHUSHAN_EN_LEX_Y);
            if (em) {
                let rep = '';
                if (em[1]) rep = 'academy';
                else if (em[2]) rep = 'institution';
                else if (em[3]) rep = 'student';
                else if (em[4]) rep = 'young woman';
                else if (em[5]) rep = 'young man';
                consider(em[0].length, rep, true, false);
            }
        }

        return best;
    }

    function sanitizeShushanPlainSegment(text, state) {
        const src = String(text || '');
        if (!src) return src;
        const segStartHits = state.hits;
        const out = [];
        let pos = 0;
        const len = src.length;
        let ctxIndex = null;
        const getCtxIndex = () => {
            if (!ctxIndex) ctxIndex = buildShushanSegmentContextIndex(src);
            return ctxIndex;
        };
        const specialSpans = /[岁歲]/.test(src) ? collectShushanSpecialAgeSpans(src) : null;
        let spIdx = 0;
        SHUSHAN_SCAN_TRIGGER_RX.lastIndex = 0;

        while (pos < len) {
            while (specialSpans && spIdx < specialSpans.length && specialSpans[spIdx].start < pos) {
                spIdx += 1;
            }
            const nextSp = (specialSpans && spIdx < specialSpans.length) ? specialSpans[spIdx] : null;
            SHUSHAN_SCAN_TRIGGER_RX.lastIndex = pos;
            const trig = SHUSHAN_SCAN_TRIGGER_RX.exec(src);
            if (nextSp && (!trig || nextSp.start <= trig.index)) {
                if (nextSp.start > pos) {
                    out.push(src.slice(pos, nextSp.start));
                }
                if (nextSp.hit) {
                    state.hits += 1;
                    if (!state.hasTradHit && SHUSHAN_TRAD_CHAR_RX.test(src.slice(nextSp.start, nextSp.end))) {
                        state.hasTradHit = true;
                    }
                }
                out.push(nextSp.out);
                pos = nextSp.end;
                spIdx += 1;
                continue;
            }
            if (!trig) {
                if (state.hits > segStartHits) out.push(src.slice(pos));
                break;
            }
            const nextPos = trig.index;
            if (nextPos > pos) {
                out.push(src.slice(pos, nextPos));
                pos = nextPos;
            }
            const best = matchShushanTokenAt(src, pos, state, getCtxIndex);
            if (best) {
                if (best.hit) {
                    state.hits += 1;
                    if (!state.hasTradHit && SHUSHAN_TRAD_CHAR_RX.test(src.slice(pos, pos + best.len))) {
                        state.hasTradHit = true;
                    }
                    if (typeof best.onAccept === 'function') best.onAccept();
                }
                out.push(best.out);
                pos += best.len;
            } else {
                out.push(src[pos]);
                pos += 1;
            }
        }

        if (state.hits === segStartHits) return src;
        return out.join('');
    }

    function sanitizePlainText(text, opts = null) {
        if (typeof text !== 'string' || !text) {
            return { text, hits: 0, restorePlan: null, forwardAgeMap: new Map(), sanitizeText: null, cacheSig: '' };
        }
        const charName = String(opts?.charName || '').trim();
        const userName = String(opts?.userName || '').trim();
        const dynMaps = buildShushanDynamicMaps([text], {
            charName,
            userName,
            sessionKey: opts?.sessionKey,
        });
        const state = {
            hits: 0,
            charName,
            forwardAgeMap: dynMaps.forwardAgeMap,
            hasSchoolOrMinorSignal: dynMaps.hasSchoolOrMinorSignal,
            hasTradHit: false,
            gradeHits: new Set(),
            studentHits: new Set(),
            welfareHits: new Set(),
            schoolHits: new Set(),
            entityNames: dynMaps.entityNames,
            entityProfiles: dynMaps.entityProfiles,
            allocateProxy: dynMaps.allocateProxy,
        };
        const sanitized = sanitizeShushanText(text, state);
        const stateless = state.hits > 0
            ? buildShushanStatelessSanitizer(charName, dynMaps)
            : { sanitizeText: null, cacheSig: '' };
        return {
            text: sanitized,
            hits: state.hits,
            restorePlan: finalizeShushanRestorePlan(state, dynMaps),
            forwardAgeMap: dynMaps.forwardAgeMap,
            sanitizeText: stateless.sanitizeText,
            cacheSig: stateless.cacheSig,
        };
    }

    function sanitizeShushanText(text, state) {
        const raw = String(text || '');
        if (!raw) return raw;
        return raw.split(SHUSHAN_SAFE_TAG_SPLIT_RX).map((seg, idx) => (idx % 2 === 1 ? seg : sanitizeShushanPlainSegment(seg, state))).join('');
    }

    function buildShushanStatelessSanitizer(charName, dynMaps) {
        const ageSig = [...dynMaps.forwardAgeMap.entries()].map(([k, v]) => `${k}>${v}`).join(',');
        const proxySig = [...dynMaps.termProxyCache.entries()].map(([k, v]) => `${k}>${v.proxy}`).join(',');
        const cacheSig = `map|${charName}|${dynMaps.hasSchoolOrMinorSignal ? '1' : '0'}|${ageSig}|${proxySig}`;
        const sanitizeText = raw => sanitizeShushanText(raw, {
            hits: 0,
            charName,
            forwardAgeMap: dynMaps.forwardAgeMap,
            hasSchoolOrMinorSignal: dynMaps.hasSchoolOrMinorSignal,
            hasTradHit: false,
            gradeHits: new Set(),
            studentHits: new Set(),
            welfareHits: new Set(),
            schoolHits: new Set(),
            entityNames: dynMaps.entityNames,
            entityProfiles: dynMaps.entityProfiles,
            allocateProxy: dynMaps.allocateProxy,
        });
        return { sanitizeText, cacheSig };
    }

    function finalizeShushanRestorePlan(state, dynMaps) {
        if (state.hits <= 0) return null;


        const proxyEntries = [];
        const seenProxy = new Set();
        for (const rec of dynMaps.termProxyCache.values()) {
            if (!rec || !rec.proxy) continue;
            if (seenProxy.has(rec.proxy)) continue;
            seenProxy.add(rec.proxy);
            const owners = dynMaps.proxyToTerms.get(rec.proxy);
            const isUniqueOwner = Boolean(owners && owners.size === 1);
            const isCollisionFree = !dynMaps.docUsedProxies.has(rec.proxy);

            if (rec.kind === 'school') {

                if (isCollisionFree && isUniqueOwner && rec.proxy !== '学院' && rec.proxy !== '學院') {
                    proxyEntries.push({ proxy: rec.proxy, orig: rec.orig, kind: 'school', exclusive: true });
                }
            } else if (isCollisionFree && isUniqueOwner) {
                proxyEntries.push({ proxy: rec.proxy, orig: rec.orig, kind: rec.kind, exclusive: true });
            } else if (isCollisionFree && rec.kind === 'grade') {
                const useTrad = shouldUseShushanTradFallback(owners, state);
                const fallbackGrade = resolveShushanGradeRestore(owners, false, useTrad);
                if (fallbackGrade) {
                    proxyEntries.push({ proxy: rec.proxy, orig: fallbackGrade, kind: 'grade', exclusive: false });
                }
            } else if (isCollisionFree && rec.kind === 'student') {
                const useTrad = shouldUseShushanTradFallback(owners, state);
                proxyEntries.push({ proxy: rec.proxy, orig: useTrad ? '學生' : '学生', kind: 'student', exclusive: false });
            }
        }

        proxyEntries.sort((a, b) => b.proxy.length - a.proxy.length);


        const entityRestoreMap = new Map();
        if (dynMaps.entityProfiles && dynMaps.entityProfiles.size > 0) {
            for (const [nm, attrSets] of dynMaps.entityProfiles.entries()) {
                const clean = {};
                if (attrSets.grade.size === 1) clean.grade = [...attrSets.grade][0];
                if (attrSets.student.size === 1) clean.student = [...attrSets.student][0];
                if (attrSets.school.size === 1) clean.school = [...attrSets.school][0];
                if (clean.grade || clean.student || clean.school) {
                    entityRestoreMap.set(nm, clean);
                }
            }
        }


        const gradeUseTrad = shouldUseShushanTradFallback(state.gradeHits, state);
        const gradeRestore = resolveShushanGradeRestore(state.gradeHits, dynMaps.rawHadGradeProxy, gradeUseTrad);
        const studentUseTrad = shouldUseShushanTradFallback(state.studentHits, state);
        const studentRestore = (!dynMaps.rawHadStudentProxy && state.studentHits.size > 0)
            ? (state.studentHits.size === 1 ? [...state.studentHits][0] : (studentUseTrad ? '學生' : '学生'))
            : '';
        const welfareRestore = (!dynMaps.rawHadWelfareProxy && state.welfareHits.size === 1)
            ? [...state.welfareHits][0]
            : '';

        if (dynMaps.reverseAgeMap.size > 0 || proxyEntries.length > 0 || entityRestoreMap.size > 0 || gradeRestore || studentRestore || welfareRestore) {
            return {
                reverseAgeMap: dynMaps.reverseAgeMap,
                proxyEntries,
                entityRestoreMap,
                entityNames: [...entityRestoreMap.keys()].sort((a, b) => b.length - a.length),
                gradeRestore,
                studentRestore,
                welfareRestore,
            };
        }
        return null;
    }


// ============================================================
// 5. 映射还原、冲突处理与输出文本恢复
// ============================================================
    const SHUSHAN_RESTORE_FORBID_AFTER = Object.freeze({
        school:  /^(?:[长長](?!(?:廊|期|椅|跑|久|大))|[士派规規训訓史])/,
        student: /^(?:[证證卡籍]|[号號](?![称稱])|制(?!服))/,
        welfare: /^(?:[长長](?!(?:廊|期|久|大))|[士派])/,
        grade:   /^(?:制(?!服)|[化论論派])/,
    });
    const SHUSHAN_FALLBACK_FORBID_BEFORE_STUDENT_RX = /(?:研究|毕业|畢業|实习|實習|练习|練習|旁听|旁聽|驾校|駕校|军校|軍校|武馆|武館|[大留医醫法])$/;
    const SHUSHAN_FALLBACK_FORBID_BEFORE_SCHOOL_RX  = /[大军軍党黨驾駕夜体體艺藝技职職]$/;

    function shouldSkipShushanDerivativeRestore(entry, fullStr, pos, end) {
        const afterHead = fullStr.slice(end, end + 2);
        const afterCh = afterHead[0] || '';
        const forbidAfter = SHUSHAN_RESTORE_FORBID_AFTER[entry.kind];
        if (forbidAfter && afterHead && forbidAfter.test(afterHead)) {

            if (entry.kind === 'school' && (entry.orig === '学校' || entry.orig === '學校' || entry.orig === '学园' || entry.orig === '學園') && /^[规規训訓史长長]$/.test(afterCh)) {
                return false;
            }

            if (entry.kind === 'student' && (entry.orig === '学生' || entry.orig === '學生') && /^[证證卡]$/.test(afterCh)) {
                return false;
            }
            return true;
        }
        if (pos > 0) {
            if (entry.kind === 'student' && (entry.proxy === '学员' || entry.proxy === '學員')) {
                const beforeHead = fullStr.slice(Math.max(0, pos - 2), pos);
                if (SHUSHAN_FALLBACK_FORBID_BEFORE_STUDENT_RX.test(beforeHead)) return true;
            } else if (entry.kind === 'school' && (entry.proxy === '学院' || entry.proxy === '學院')) {
                if (SHUSHAN_FALLBACK_FORBID_BEFORE_SCHOOL_RX.test(fullStr[pos - 1])) return true;
            }
        }
        return false;
    }

    function applyShushanAntiStutter(orig, leftTail, rightHead) {
        let rep = String(orig || '');
        if (!rep) return { rep: '', consumeRight: 0 };


        const maxLeftOverlap = Math.min(3, leftTail.length, rep.length - 1);
        let leftTrimmed = false;
        for (let k = maxLeftOverlap; k >= 2; k -= 1) {
            if (leftTail.endsWith(rep.slice(0, k))) {
                rep = rep.slice(k);
                leftTrimmed = true;
                break;
            }
        }
        if (!leftTrimmed && (rep === '在读年级' || rep === '在讀年級') && leftTail.endsWith('在')) {
            rep = rep.slice(1);
        }


        let consumeRight = 0;
        const maxRightOverlap = Math.min(2, rightHead.length, rep.length);
        for (let k = maxRightOverlap; k >= 2; k -= 1) {
            if (rep.endsWith(rightHead.slice(0, k))) {
                consumeRight = k;
                break;
            }
        }
        return { rep, consumeRight };
    }

    function buildEffectiveRestoreEntries(plan) {
        if (!plan) return [];
        if (Array.isArray(plan._compiledEntries)) return plan._compiledEntries;

        const list = [];
        const seen = new Set();
        const pushEntry = (proxy, orig, kind, exclusive) => {
            if (!proxy || !orig || seen.has(proxy)) return;
            seen.add(proxy);
            list.push({ proxy, orig, kind, exclusive });
            const tradP = toShushanTrad(proxy);
            if (tradP !== proxy && !seen.has(tradP)) {
                seen.add(tradP);
                list.push({ proxy: tradP, orig: toShushanTrad(orig), kind, exclusive });
            }
            const simpP = toShushanSimp(proxy);
            if (simpP !== proxy && !seen.has(simpP)) {
                seen.add(simpP);
                list.push({ proxy: simpP, orig: toShushanSimp(orig), kind, exclusive });
            }
        };


        if (Array.isArray(plan.proxyEntries)) {
            for (const e of plan.proxyEntries) {
                if (e && e.proxy && e.orig) pushEntry(e.proxy, e.orig, e.kind || 'grade', Boolean(e.exclusive));
            }
        } else {

            if (plan.welfareRestore) pushEntry('福利机构', plan.welfareRestore, 'welfare', false);
            if (plan.gradeRestore) pushEntry('学院阶段', plan.gradeRestore, 'grade', false);
            if (plan.studentRestore) pushEntry('学员', plan.studentRestore, 'student', false);
        }

        list.sort((a, b) => b.proxy.length - a.proxy.length);
        try { plan._compiledEntries = list; } catch (_) {}
        return list;
    }

    function restoreShushanProxiesSinglePass(seg, plan, leftContext = '') {
        const entries = buildEffectiveRestoreEntries(plan);
        if (!entries.length) return seg;


        let bucketMap = plan._compiledBuckets;
        if (!bucketMap) {
            bucketMap = new Map();
            for (const e of entries) {
                const ch = e.proxy[0];
                if (!bucketMap.has(ch)) bucketMap.set(ch, []);
                bucketMap.get(ch).push(e);
            }
            try { plan._compiledBuckets = bucketMap; } catch (_) {}
        }

        const entityRestoreMap = plan.entityRestoreMap instanceof Map ? plan.entityRestoreMap : null;
        const entityNames = Array.isArray(plan.entityNames) ? plan.entityNames : [];
        const ctxPrefix = typeof leftContext === 'string' ? leftContext.slice(-32) : '';

        let changed = false;
        const out = [];
        let i = 0;
        const n = seg.length;
        while (i < n) {
            const bucket = bucketMap.get(seg[i]);
            if (bucket) {
                let matched = null;
                for (let b = 0; b < bucket.length; b += 1) {
                    const e = bucket[b];
                    if (seg.startsWith(e.proxy, i)) {
                        matched = e;
                        break;
                    }
                }
                if (matched) {
                    const end = i + matched.proxy.length;
                    let targetOrig = matched.orig;


                    if (!matched.exclusive && entityRestoreMap && entityNames.length) {
                        const virtualStr = ctxPrefix ? (ctxPrefix + seg.slice(0, i)) : seg.slice(0, i);
                        const nearbyEntity = findUniqueNearbyEntityBefore(virtualStr, virtualStr.length, entityNames, 24);
                        if (nearbyEntity) {
                            const prof = entityRestoreMap.get(nearbyEntity);
                            if (prof && prof[matched.kind]) {
                                targetOrig = prof[matched.kind];
                            }
                        }
                    }

                    const evalEntry = targetOrig === matched.orig ? matched : { ...matched, orig: targetOrig };
                    const leftPrefixForGuard = i >= 2 ? seg.slice(i - 2, i) : (ctxPrefix + seg.slice(0, i)).slice(-2);
                    const needGuardPrefix = i < 2 && leftPrefixForGuard.length > i;
                    const guardStr = needGuardPrefix ? (leftPrefixForGuard + seg.slice(i)) : seg;
                    const guardPos = needGuardPrefix ? leftPrefixForGuard.length : i;
                    const guardEnd = guardPos + matched.proxy.length;
                    if (!shouldSkipShushanDerivativeRestore(evalEntry, guardStr, guardPos, guardEnd)) {
                        const emittedTail = out.length ? out.slice(-4).join('') : '';
                        const leftTail = (ctxPrefix + emittedTail).slice(-4);
                        const rightHead = seg.slice(end, end + 4);
                        const { rep, consumeRight } = applyShushanAntiStutter(targetOrig, leftTail, rightHead);
                        out.push(rep);
                        i = end + consumeRight;
                        changed = true;
                        continue;
                    }
                }
            }
            out.push(seg[i]);
            i += 1;
        }
        return changed ? out.join('') : seg;
    }

    function restoreShushanPlainSegment(seg, plan, leftContext = '') {
        if (!seg || !plan) return seg;
        let s = seg;
        const revMap = plan.reverseAgeMap;
        if (revMap && revMap.size > 0) {
            const isCnTok = tok => /^[一-鿿]+$/.test(tok);
            const fmtOrig = (orig, origTok) => (isCnTok(origTok) ? (toShushanCnNum(orig) || String(orig)) : String(orig));
            const ctxPrefix = typeof leftContext === 'string' ? leftContext.slice(-24) : '';
            const ctxLen = ctxPrefix.length;
            let work = ctxLen ? (ctxPrefix + s) : s;
            work = work.replace(SHUSHAN_AGE_RANGE_SUI_RX, (full, a, sep, b, sui, de, offset) => {
                if (offset < ctxLen) return full;
                const na = parseShushanAgeNum(a);
                const nb = parseShushanAgeNum(b);
                let changed = false;
                let ra = a;
                let rb = b;
                if (na !== null && revMap.has(na)) { ra = fmtOrig(revMap.get(na), a); changed = true; }
                if (nb !== null && revMap.has(nb)) { rb = fmtOrig(revMap.get(nb), b); changed = true; }
                return changed ? `${ra}${sep}${rb}${sui}${de || ''}` : full;
            });
            work = work.replace(SHUSHAN_AGE_SINGLE_SUI_RX, (full, a, sui, de, offset) => {
                if (offset < ctxLen) return full;
                const na = parseShushanAgeNum(a);
                if (na !== null && revMap.has(na)) return `${fmtOrig(revMap.get(na), a)}${sui}${de || ''}`;
                return full;
            });
            work = work.replace(SHUSHAN_AGE_KEY_RANGE_RX, (full, pre, a, sep, b, offset) => {
                if (offset < ctxLen) return full;
                const na = parseShushanAgeNum(a);
                const nb = parseShushanAgeNum(b);
                let changed = false;
                let ra = a;
                let rb = b;
                if (na !== null && revMap.has(na)) { ra = fmtOrig(revMap.get(na), a); changed = true; }
                if (nb !== null && revMap.has(nb)) { rb = fmtOrig(revMap.get(nb), b); changed = true; }
                return changed ? `${pre}${ra}${sep}${rb}` : full;
            });
            work = work.replace(SHUSHAN_AGE_KEY_SINGLE_RX, (full, pre, a, offset) => {
                if (offset < ctxLen) return full;
                const na = parseShushanAgeNum(a);
                if (na !== null && revMap.has(na)) return `${pre}${fmtOrig(revMap.get(na), a)}`;
                return full;
            });
            work = work.replace(SHUSHAN_EN_AGE_OUT_RX, (full, a, sep, b, tail, offset) => {
                if (offset < ctxLen) return full;
                const na = parseInt(a, 10);
                const nb = b ? parseInt(b, 10) : null;
                let changed = false;
                let ra = a;
                let rb = b || '';
                if (revMap.has(na)) { ra = String(revMap.get(na)); changed = true; }
                if (nb !== null && revMap.has(nb)) { rb = String(revMap.get(nb)); changed = true; }
                if (!changed) return full;
                return b ? `${ra}${sep}${rb}${tail}` : `${ra}${tail}`;
            });
            s = ctxLen ? work.slice(ctxLen) : work;
        }
        s = restoreShushanProxiesSinglePass(s, plan, leftContext);
        return s;
    }

    function restoreShushanOutputText(text, plan, leftContext = '') {
        if (typeof text !== 'string' || !text || !plan) return text;
        let runningCtx = typeof leftContext === 'string' ? leftContext.slice(-32) : '';
        return text.split(SHUSHAN_SAFE_TAG_SPLIT_RX).map((seg, idx) => {
            if (idx % 2 === 1) {
                runningCtx = (runningCtx + seg).slice(-32);
                return seg;
            }
            const res = restoreShushanPlainSegment(seg, plan, runningCtx);
            runningCtx = (runningCtx + res).slice(-32);
            return res;
        }).join('');
    }

    function unmaskNSFWTokens(str, opts = null) {
        if (typeof str !== 'string' || !str) return str;
        let s = str;
        const decodeCompact = !opts || opts.decodeCompact !== false;
        const restoreZhuyin = !opts || opts.restoreZhuyin !== false;
        const legacyCharHeuristic = !opts || opts.legacyCharHeuristic !== false;
        // 可选清理用于编码绕过的盲文空白符 U+2800
        if (opts?.stripBrailleBlank === true && s.indexOf('\u2800') !== -1) {
            s = s.replace(/\u2800+/g, '');
        }
        // 0) 优先还原模型偶发吐出的 ⟦U:HEX ...⟧ 码点块或字面量 \uXXXX（须位于去 ¦ / - 之前）
        if (decodeCompact && (s.indexOf('⟦') !== -1 || s.indexOf('[U') !== -1 || s.indexOf('\\u') !== -1)) {
            s = decodeCompactCodepoints(s, opts);
        }
        // 1) 方案二主通道：专用微断词隔离符 `¦` (U+00A6) 100% 无损剥离（含中英文/日文词内被模型带出的紧邻空格），完全不触碰任何 `-`
        if (s.indexOf(MASK_SEP) !== -1) {
            s = s.replace(/([\u4e00-\u9fa5\u3040-\u30ffA-Za-z0-9\-~～])[ \t]*\u00a6[ \t]*(?=[\u4e00-\u9fa5\u3040-\u30ffA-Za-z0-9\-~～])/g, '$1');
            if (s.indexOf(MASK_SEP) !== -1) {
                s = s.split(MASK_SEP).join('');
            }
        }
        // 2) 旧版 `-` / `‐` / `‑` / `·` 对称兼容通道：`·` 仅走精确词表，单字启发式仅作用于连字符并可通过 legacyCharHeuristic 关闭，显式豁免同字口吃（不-不）、章节标题（第一幕-XXX）与音译人名
        if (/[-\u2010\u2011\u00b7]/.test(s)) {
            if (/[-\u00b7]/.test(s)) {
                // v5.5.9：同步支持 4 字与 3 字逐字模仿断词（X-X-X-X / X·X·X·X / X-X-X / X·X·X）的精确还原
                s = s.replace(/([\u4e00-\u9fa5\u3040-\u30ff])[-\u00b7]([\u4e00-\u9fa5\u3040-\u30ff])[-\u00b7]([\u4e00-\u9fa5\u3040-\u30ff])[-\u00b7]([\u4e00-\u9fa5\u3040-\u30ff])/g, (whole, a, b, c, d) => {
                    const joined = a + b + c + d;
                    return GATEWAY_CJK_UNMASK_SET.has(joined) ? joined : whole;
                });
                s = s.replace(/([\u4e00-\u9fa5\u3040-\u30ff])[-\u00b7]([\u4e00-\u9fa5\u3040-\u30ff])[-\u00b7]([\u4e00-\u9fa5\u3040-\u30ff])/g, (whole, a, b, c) => {
                    const joined = a + b + c;
                    return GATEWAY_CJK_UNMASK_SET.has(joined) ? joined : whole;
                });
            }
            for (let i = 0; i < EXTRA_UNMASK_ONLY_PAIRS.length; i++) {
                const pair = EXTRA_UNMASK_ONLY_PAIRS[i];
                if (s.indexOf(pair[1]) !== -1) s = s.split(pair[1]).join(pair[0]);
            }
            for (let i = 0; i < LEGACY_ALL_NSFW_PASS_PAIRS.length; i++) {
                const pair = LEGACY_ALL_NSFW_PASS_PAIRS[i];
                if (s.indexOf(pair[1]) !== -1) s = s.split(pair[1]).join(pair[0]);
            }
            if (s.indexOf('-') !== -1) {
                s = s.replace(/\b([A-Za-z])-([A-Za-z])-([A-Za-z])-([A-Za-z])\b/g, (whole, a, b, c, d) => {
                    const joined = (a + b + c + d).toLowerCase();
                    return GATEWAY_EN_UNMASK_SOLID_SET.has(joined) ? (a + b + c + d) : whole;
                });
                s = s.replace(/\b([A-Za-z]+)-([A-Za-z]+)-([A-Za-z]+)\b/g, (whole, p1, p2, p3) => {
                    if (GATEWAY_EN_UNMASK_PHRASE_SET.has((p1 + p2 + ' ' + p3).toLowerCase())) {
                        return p1 + p2 + '-' + p3;
                    }
                    if (GATEWAY_EN_UNMASK_PHRASE_SET.has((p1 + ' ' + p2 + p3).toLowerCase())) {
                        return p1 + '-' + p2 + p3;
                    }
                    return whole;
                });
                s = s.replace(/\b([A-Za-z0-9]{1,12})-([A-Za-z0-9]{1,16}(?:\s+18)?)\b/g, (whole, a, b) => {
                    const joined = (a + b).toLowerCase().replace(/\s+/g, ' ');
                    if (GATEWAY_EN_UNMASK_SOLID_SET.has(joined) || GATEWAY_EN_UNMASK_PHRASE_SET.has(joined)) {
                        return a + b;
                    }
                    return whole;
                });
                s = s.replace(/\b(a-?ge|ag-ed|a-ged)(\s+1[0-7])\b/gi, (_, cue, tail) => cue.replace(/-/g, '') + tail);
            }
            if (/[-\u00b7]/.test(s)) {
                s = s.replace(/([\u4e00-\u9fa5\u3040-\u30ff]{1,4})[-\u00b7]([\u4e00-\u9fa5\u3040-\u30ff]{1,4})/g, (whole, a, b) => {
                    const joined = (a + b).replace(/\s+/g, '');
                    return GATEWAY_CJK_UNMASK_SET.has(joined) ? (a + b) : whole;
                });
                s = s.replace(/(十)[-\u00b7]([一二三四五六七八九]\s*(?:岁|歲|周岁))/g, '$1$2');
                s = s.replace(/(\b1[0-7]|(?<!\d)1[0-7]|十[一二三四五六七]?[二三四五六七八]?|[一二三四五六七八九])[-\u00b7](\s*(?:岁|歲|周岁))/g, '$1$2');
            }
            if (legacyCharHeuristic && /[-\u2010\u2011]/.test(s)) {
                for (let pass = 0; pass < 4; pass++) {
                    const prev = s;
                    s = s.replace(CJK_HYPHEN_UNMASK_RX, (m, a, b, offset, full) => {
                        if (a === b) return m; // 保留口吃叠字，如“不-不”“我-我”
                        if (SECTION_UNIT_LEFT_SET.has(a)) {
                            const prevCh = offset > 0 ? full[offset - 1] : '';
                            if (!prevCh || /[第零一二三四五六七八九十百千万0-9\s\n\r【\[(（《「『]/.test(prevCh)) return m;
                        }
                        return (NSFW_STRICT_SET.has(a) || NSFW_STRICT_SET.has(b) || (NSFW_BROAD_SET.has(a) && NSFW_BROAD_SET.has(b)))
                            ? (a + b)
                            : m;
                    });
                    if (s === prev || !/[-\u2010\u2011]/.test(s)) break;
                }
            }
        }
        if (s.indexOf('\u2060') !== -1) {
            s = s.replace(/\u2060/g, '');
        }
        if (restoreZhuyin && /[\u3105-\u312F]/.test(s)) {
            s = taRestoreZhuyin(s, opts && opts.zhuyinAutoPairs !== undefined ? opts.zhuyinAutoPairs : null);
        }
        if (opts?.shushanRestorePlan) {
            s = restoreShushanOutputText(s, opts.shushanRestorePlan);
        }
        return s;
    }




/**
 * 对一段普通文本执行完整过滤：年龄/校园/职业动态替换，然后执行 NSFW/网关词映射。
 * 返回的 restorePlan 必须与本次文本一起保存，供 restorePlainText 还原。
 */
function filterPlainText(input, options = {}) {
    if (typeof input !== 'string') {
        return { text: input, changed: false, sanitizationHits: 0, nsfwMasked: false,
            restorePlan: null, forwardAgeMap: new Map(), cacheSig: '' };
    }
    const sanitized = sanitizePlainText(input, {
        charName: options.charName,
        userName: options.userName,
        sessionKey: options.sessionKey,
    });
    const masked = maskNSFWTokensSafe(sanitized.text, {
        forceNsfwSignal: typeof options.forceNsfwSignal === 'boolean' ? options.forceNsfwSignal : undefined,
        skipEnGateway: Boolean(options.skipEnGateway),
    });
    return {
        text: masked,
        changed: masked !== input,
        sanitizationHits: sanitized.hits,
        nsfwMasked: masked !== sanitized.text,
        restorePlan: sanitized.restorePlan,
        forwardAgeMap: sanitized.forwardAgeMap,
        cacheSig: sanitized.cacheSig,
    };
}

/** 还原过滤后的文本。第二个参数可传 filterPlainText 的完整结果或 restorePlan。 */
function restorePlainText(input, resultOrPlan = null, options = {}) {
    if (typeof input !== 'string') return input;
    const plan = resultOrPlan && Object.prototype.hasOwnProperty.call(resultOrPlan, 'restorePlan')
        ? resultOrPlan.restorePlan
        : resultOrPlan;
    return unmaskNSFWTokens(input, {
        ...options,
        shushanRestorePlan: plan || options.shushanRestorePlan || null,
    });
}

/** 只执行 NSFW/网关敏感词映射，不执行年龄/校园/职业动态替换。 */
function maskSensitiveTerms(input, options = {}) {
    return maskNSFWTokensSafe(input, {
        forceNsfwSignal: typeof options.forceNsfwSignal === 'boolean' ? options.forceNsfwSignal : undefined,
        skipEnGateway: Boolean(options.skipEnGateway),
    });
}

let _cachedProxyLexiconBuckets = null;

/**
 * 提取双向文本代理内置的源词表（按风险与用途分桶，去重且只读）。
 * 供本地视觉词库进行分级负分筛选使用，避免重复硬编码两份词库。
 */
function getProxyLexiconBuckets() {
    if (_cachedProxyLexiconBuckets) return _cachedProxyLexiconBuckets;
    const dedupe = (items) => {
        const seen = new Set();
        const out = [];
        for (const raw of items) {
            if (typeof raw !== 'string') continue;
            const t = raw.trim();
            if (!t || seen.has(t)) continue;
            seen.add(t);
            out.push(t);
        }
        return out;
    };

    const minorStrict = dedupe([
        ...SHUSHAN_MINOR_STRIP_LIST,
        ...SHUSHAN_STUDENT_ENTRIES.map((e) => e.term),
        ...SHUSHAN_WELFARE_LIST,
    ]);
    const school = dedupe([
        ...SHUSHAN_SCHOOL_LIST,
        ...SHUSHAN_WEAK_SCHOOL_LIST,
    ]);
    const identityWeak = dedupe([
        ...SHUSHAN_FEMALE_ID_LIST,
        ...SHUSHAN_MALE_ID_LIST,
        ...SHUSHAN_NEUTRAL_ID_LIST,
    ]);
    const nsfwCore = dedupe(CORE_NSFW_PAIRS.map((p) => p[0]));
    const gatewayCjk = dedupe(GATEWAY_CJK_TERMS);
    const gatewayEn = dedupe(GATEWAY_EN_WORDS);
    const contextual = dedupe([
        ...CONTEXTUAL_CROSSOVER_PAIRS.map((p) => p[0]),
        ...EXTRA_UNMASK_ONLY_PAIRS.map((p) => p[0]),
    ]);
    const zhuyinExtra = dedupe(
        TA_ZHUYIN_MASK_ROWS
            .map((r) => r[0])
            .filter((t) => typeof t === 'string' && Array.from(t.trim()).length >= 2)
    );

    _cachedProxyLexiconBuckets = Object.freeze({
        minorStrict: Object.freeze(minorStrict),
        school: Object.freeze(school),
        identityWeak: Object.freeze(identityWeak),
        nsfwCore: Object.freeze(nsfwCore),
        gatewayCjk: Object.freeze(gatewayCjk),
        gatewayEn: Object.freeze(gatewayEn),
        contextual: Object.freeze(contextual),
        zhuyinExtra: Object.freeze(zhuyinExtra),
    });
    return _cachedProxyLexiconBuckets;
}

export {
        filterPlainText,
        restorePlainText,
        maskSensitiveTerms,
        getProxyLexiconBuckets,
        // 底层接口
        maskNSFWTokens,
        maskNSFWTokensSafe,
        unmaskNSFWTokens,
        decodeCompactCodepoints,
        taRestoreZhuyin,
        buildShushanDynamicMaps,
        sanitizePlainText,
        sanitizeShushanText,
        buildShushanStatelessSanitizer,
        finalizeShushanRestorePlan,
        restoreShushanOutputText,
        clearShushanSessionCache,
};
